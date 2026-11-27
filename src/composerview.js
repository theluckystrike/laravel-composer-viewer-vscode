'use strict';
// Offline static parser for composer.json, composer.lock, phpunit.xml, pint.json and phpstan.neon.
// Zero network, zero subprocesses, plain JavaScript.

function findLine(text, needle) {
  if (!needle) return 1;
  const idx = text.indexOf(needle);
  if (idx < 0) return 1;
  return text.slice(0, idx).split(/\r?\n/).length;
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function detectFormat(fileName, text) {
  const b = String(fileName || '').toLowerCase();
  if (b === 'composer.lock') return 'Composer Lockfile';
  if (b === 'composer.json') return 'Composer Manifest';
  if (b.startsWith('phpunit.xml')) return 'PHPUnit Config';
  if (b === 'pint.json') return 'Laravel Pint';
  if (b.startsWith('phpstan.neon')) return 'PHPStan Config';
  const trimmed = text.trim();
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<phpunit')) return 'PHPUnit Config';
  if (trimmed.startsWith('{')) return 'Composer Manifest';
  return 'PHPStan Config';
}

function isSecretKey(k) {
  return /(app_key|password|passwd|secret|token|api[_-]?key|private[_-]?key|jwt|aws_secret)/i.test(String(k || ''));
}

function isPlaceholderVal(v) {
  const s = String(v || '').trim();
  if (!s) return true;
  if (/^(\$\{.*\}|%.*%|<.*>|null|false|true|sqlite|:memory:|array|sync|log|testing|example|changeme|your[_-]|dummy|test)$/i.test(s)) return true;
  if (/^base64:A{10,}/i.test(s)) return true;
  return false;
}

function parseComposerConfig(rawBuf, fileName = 'composer.json') {
  const text = Buffer.isBuffer(rawBuf) ? rawBuf.toString('utf8') : String(rawBuf || '');
  const lines = text.split(/\r?\n/);
  const totalLines = lines.length;
  const format = detectFormat(fileName, text);

  const rows = [];
  const packageItems = [];
  const autoloadItems = [];
  const hygieneItems = [];
  const findings = [];
  let rowIdx = 0;

  function addFinding(severity, rule, target, line, message) {
    const f = { severity, rule, target, line, message };
    findings.push(f);
    return f;
  }

  function addRow({ line, name, scope, kind, badge, value, security, raw, attrs, rowFindings }) {
    rowIdx += 1;
    const fl = rowFindings || [];
    const errorCount = fl.filter((x) => x.severity === 'error').length;
    const warningCount = fl.filter((x) => x.severity === 'warning').length;
    const risk = errorCount > 0 ? 'high' : warningCount > 0 ? 'medium' : 'low';
    rows.push({
      index: rowIdx,
      line: line || 1,
      name: String(name),
      scope: String(scope || 'root'),
      kind: String(kind || 'setting'),
      badge: String(badge || kind || 'setting'),
      value: String(value == null ? '' : value),
      security: String(security || (errorCount ? 'error' : warningCount ? 'warning' : 'ok')),
      risk,
      errorCount,
      warningCount,
      raw: String(raw || `${name}: ${value}`),
      attrs: attrs || {},
      findings: fl,
    });
  }

  function addHygiene(check, target, line, status, detail) {
    hygieneItems.push({ line: line || 1, check, target, status, detail });
  }

  if (format === 'Composer Manifest') {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`Invalid JSON in ${fileName}: ${e.message}`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`${fileName} must contain a JSON object.`);
    }

    if (data.name) {
      addRow({
        line: findLine(text, `"name"`),
        name: data.name,
        scope: 'manifest',
        kind: 'setting',
        badge: 'project',
        value: `${data.type || 'project'} · ${data.license || 'unspecified'}`,
        raw: JSON.stringify({ name: data.name, type: data.type, license: data.license }, null, 2),
        attrs: { type: data.type || 'project', license: data.license || 'unspecified' },
      });
    }

    const req = data.require && typeof data.require === 'object' ? data.require : {};
    const reqDev = data['require-dev'] && typeof data['require-dev'] === 'object' ? data['require-dev'] : {};

    for (const [scopeLabel, pkgMap] of [['require', req], ['require-dev', reqDev]]) {
      for (const [pkg, ver] of Object.entries(pkgMap)) {
        const line = findLine(text, `"${pkg}"`);
        const vStr = String(ver);
        const rf = [];
        if (vStr === '*' || /^dev-(main|master)$/i.test(vStr) || vStr.includes('@dev')) {
          const sev = scopeLabel === 'require' ? 'error' : 'warning';
          rf.push(addFinding(sev, 'unpinned-constraint', pkg, line, `Constraint "${vStr}" in ${scopeLabel} is unpinned or tracks a mutable dev branch.`));
        }
        const status = rf.some((x) => x.severity === 'error') ? 'error' : rf.length ? 'warning' : 'ok';
        packageItems.push({ line, scope: scopeLabel, name: pkg, version: vStr, license: '-', status, detail: rf.length ? rf[0].message : 'Pinned version constraint' });
        addRow({
          line,
          name: pkg,
          scope: scopeLabel,
          kind: 'package',
          badge: scopeLabel === 'require' ? 'pkg' : 'dev',
          value: vStr,
          raw: `"${pkg}": "${vStr}"`,
          attrs: { scope: scopeLabel, constraint: vStr },
          rowFindings: rf,
        });
      }
    }

    // Autoload & autoload-dev
    for (const autoKey of ['autoload', 'autoload-dev']) {
      const section = data[autoKey];
      if (!section || typeof section !== 'object') continue;
      for (const [strategy, mapping] of Object.entries(section)) {
        if (mapping && typeof mapping === 'object' && !Array.isArray(mapping)) {
          for (const [ns, targetPath] of Object.entries(mapping)) {
            const line = findLine(text, `"${ns}"`);
            const val = Array.isArray(targetPath) ? targetPath.join(', ') : String(targetPath);
            autoloadItems.push({ line, group: `${autoKey}.${strategy}`, name: ns, target: val, status: 'ok', detail: `${strategy.toUpperCase()} namespace mapping` });
            addRow({
              line,
              name: ns,
              scope: `${autoKey}.${strategy}`,
              kind: 'autoload',
              badge: strategy,
              value: val,
              raw: `"${ns}": ${JSON.stringify(targetPath)}`,
              attrs: { section: autoKey, strategy, target: val },
            });
          }
        } else if (Array.isArray(mapping)) {
          for (const item of mapping) {
            const line = findLine(text, String(item));
            autoloadItems.push({ line, group: `${autoKey}.${strategy}`, name: String(item), target: strategy, status: 'ok', detail: `${strategy} entry` });
            addRow({
              line,
              name: String(item),
              scope: `${autoKey}.${strategy}`,
              kind: 'autoload',
              badge: strategy,
              value: String(item),
              raw: JSON.stringify(item),
              attrs: { section: autoKey, strategy },
            });
          }
        }
      }
    }

    // Scripts
    if (data.scripts && typeof data.scripts === 'object') {
      for (const [scriptName, cmd] of Object.entries(data.scripts)) {
        const line = findLine(text, `"${scriptName}"`);
        const cmdStr = Array.isArray(cmd) ? cmd.join(' && ') : String(cmd);
        const rf = [];
        if (/(curl\s+.*\|\s*(sh|bash)|--no-verify|APP_DEBUG\s*=\s*true)/i.test(cmdStr)) {
          rf.push(addFinding('warning', 'risky-script', scriptName, line, `Composer script "${scriptName}" runs a risky shell pattern or enables APP_DEBUG.`));
        }
        autoloadItems.push({ line, group: 'scripts', name: scriptName, target: cmdStr, status: rf.length ? 'warning' : 'ok', detail: rf.length ? rf[0].message : 'Composer lifecycle script' });
        addRow({
          line,
          name: scriptName,
          scope: 'scripts',
          kind: 'script',
          badge: 'script',
          value: cmdStr,
          raw: `"${scriptName}": ${JSON.stringify(cmd, null, 2)}`,
          attrs: { command: cmdStr },
          rowFindings: rf,
        });
      }
    }

    // Repositories
    const repos = Array.isArray(data.repositories) ? data.repositories : (data.repositories && typeof data.repositories === 'object' ? Object.values(data.repositories) : []);
    for (const repo of repos) {
      if (!repo || typeof repo !== 'object') continue;
      const url = String(repo.url || '');
      const line = findLine(text, url || '"repositories"');
      const rf = [];
      if (/^http:\/\//i.test(url)) {
        rf.push(addFinding('error', 'insecure-repo-url', url, line, `Repository URL "${url}" uses plaintext HTTP instead of HTTPS.`));
      }
      addHygiene('repository-transport', url || repo.type || 'repo', line, rf.length ? 'error' : 'ok', rf.length ? rf[0].message : `Repository (${repo.type || 'vcs'}) uses safe transport`);
      addRow({
        line,
        name: url || repo.type || 'repository',
        scope: 'repositories',
        kind: 'hygiene',
        badge: 'repo',
        value: repo.type || 'vcs',
        raw: JSON.stringify(repo, null, 2),
        attrs: { type: repo.type || 'vcs', url },
        rowFindings: rf,
      });
    }

    // Security hygiene checks on config & stability
    const cfg = data.config && typeof data.config === 'object' ? data.config : {};
    const secureHttpLine = findLine(text, '"secure-http"');
    if (cfg['secure-http'] === false) {
      const f = addFinding('error', 'secure-http-disabled', 'config.secure-http', secureHttpLine, 'config.secure-http is false, allowing unencrypted package downloads.');
      addHygiene('secure-http', 'config.secure-http', secureHttpLine, 'error', f.message);
      addRow({ line: secureHttpLine, name: 'config.secure-http', scope: 'config', kind: 'hygiene', badge: 'security', value: 'false', raw: '"secure-http": false', attrs: { value: false }, rowFindings: [f] });
    } else {
      addHygiene('secure-http', 'config.secure-http', secureHttpLine, 'ok', 'HTTPS enforcement is active (default true).');
    }

    const allowPlugins = cfg['allow-plugins'];
    const apLine = findLine(text, '"allow-plugins"');
    if (allowPlugins === true) {
      const f = addFinding('error', 'wildcard-allow-plugins', 'config.allow-plugins', apLine, 'config.allow-plugins is true, allowing any dependency to run Composer plugin code.');
      addHygiene('allow-plugins', 'config.allow-plugins', apLine, 'error', f.message);
      addRow({ line: apLine, name: 'config.allow-plugins', scope: 'config', kind: 'hygiene', badge: 'security', value: 'true (wildcard)', raw: '"allow-plugins": true', attrs: { value: true }, rowFindings: [f] });
    } else if (allowPlugins && typeof allowPlugins === 'object') {
      const enabledCount = Object.values(allowPlugins).filter(Boolean).length;
      addHygiene('allow-plugins', 'config.allow-plugins', apLine, 'ok', `${enabledCount} explicitly allowlisted plugin(s).`);
      addRow({ line: apLine, name: 'config.allow-plugins', scope: 'config', kind: 'hygiene', badge: 'security', value: `${enabledCount} allowlisted`, raw: JSON.stringify(allowPlugins, null, 2), attrs: allowPlugins });
    }

    const minStab = data['minimum-stability'];
    const prefStable = data['prefer-stable'];
    if (minStab && String(minStab).toLowerCase() === 'dev' && prefStable !== true) {
      const msLine = findLine(text, '"minimum-stability"');
      const f = addFinding('warning', 'dev-minimum-stability', 'minimum-stability', msLine, 'minimum-stability is "dev" without prefer-stable: true.');
      addHygiene('minimum-stability', 'minimum-stability', msLine, 'warning', f.message);
      addRow({ line: msLine, name: 'minimum-stability', scope: 'root', kind: 'hygiene', badge: 'stability', value: 'dev (prefer-stable off)', raw: `"minimum-stability": "${minStab}"`, attrs: { minimumStability: minStab, preferStable: !!prefStable }, rowFindings: [f] });
    } else if (minStab) {
      addHygiene('minimum-stability', 'minimum-stability', findLine(text, '"minimum-stability"'), 'ok', `minimum-stability=${minStab}, prefer-stable=${!!prefStable}`);
    }
  } else if (format === 'Composer Lockfile') {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`Invalid JSON in ${fileName}: ${e.message}`);
    }
    for (const [scopeLabel, arr] of [['packages', data.packages || []], ['packages-dev', data['packages-dev'] || []]]) {
      if (!Array.isArray(arr)) continue;
      for (const pkg of arr) {
        if (!pkg || typeof pkg !== 'object') continue;
        const name = String(pkg.name || 'unknown');
        const ver = String(pkg.version || '');
        const line = findLine(text, `"${name}"`);
        const rf = [];
        if (pkg.abandoned) {
          const rep = typeof pkg.abandoned === 'string' ? ` Use ${pkg.abandoned}.` : '';
          rf.push(addFinding('warning', 'abandoned-package', name, line, `Locked package "${name}" (${ver}) is marked abandoned.${rep}`));
        }
        const distUrl = pkg.dist && pkg.dist.url ? String(pkg.dist.url) : '';
        if (/^http:\/\//i.test(distUrl)) {
          rf.push(addFinding('error', 'insecure-dist-url', name, line, `Package "${name}" dist URL uses HTTP: ${distUrl}`));
        }
        const lic = Array.isArray(pkg.license) ? pkg.license.join(', ') : String(pkg.license || 'unknown');
        const status = rf.some((x) => x.severity === 'error') ? 'error' : rf.length ? 'warning' : 'ok';
        packageItems.push({ line, scope: scopeLabel, name, version: ver, license: lic, status, detail: rf.length ? rf[0].message : (pkg.description || 'Locked package') });
        addRow({
          line,
          name,
          scope: scopeLabel,
          kind: 'package',
          badge: scopeLabel === 'packages' ? 'locked' : 'dev-lock',
          value: `${ver} (${lic})`,
          raw: JSON.stringify({ name, version: ver, license: pkg.license, abandoned: pkg.abandoned || false }, null, 2),
          attrs: { version: ver, license: lic, abandoned: pkg.abandoned || false, distUrl },
          rowFindings: rf,
        });
      }
    }
    const abandonedCount = findings.filter((f) => f.rule === 'abandoned-package').length;
    addHygiene('lockfile-abandoned', 'composer.lock', 1, abandonedCount > 0 ? 'warning' : 'ok', abandonedCount > 0 ? `${abandonedCount} abandoned package(s) locked.` : 'No abandoned packages in lockfile.');
  } else if (format === 'PHPUnit Config') {
    const suiteRe = /<testsuite\b[^>]*name=["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = suiteRe.exec(text)) !== null) {
      const line = text.slice(0, m.index).split(/\r?\n/).length;
      autoloadItems.push({ line, group: 'testsuite', name: m[1], target: 'phpunit', status: 'ok', detail: 'PHPUnit test suite' });
      addRow({ line, name: m[1], scope: 'testsuites', kind: 'script', badge: 'suite', value: 'testsuite', raw: m[0], attrs: { suite: m[1] } });
    }
    const envRe = /<(?:env|server)\b[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*\/?>/gi;
    while ((m = envRe.exec(text)) !== null) {
      const line = text.slice(0, m.index).split(/\r?\n/).length;
      const k = m[1];
      const v = m[2];
      const rf = [];
      if (isSecretKey(k) && !isPlaceholderVal(v)) {
        rf.push(addFinding('error', 'hardcoded-phpunit-secret', k, line, `PHPUnit env "${k}" contains a non-placeholder secret literal.`));
      }
      addHygiene('phpunit-env', k, line, rf.length ? 'error' : 'ok', rf.length ? rf[0].message : `${k}=${v}`);
      addRow({ line, name: k, scope: 'php.env', kind: 'hygiene', badge: 'env', value: rf.length ? '[REDACTED SECRET]' : v, raw: m[0], attrs: { name: k, value: rf.length ? '[REDACTED]' : v }, rowFindings: rf });
    }
  } else if (format === 'Laravel Pint') {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`Invalid JSON in ${fileName}: ${e.message}`);
    }
    if (data.preset) {
      const line = findLine(text, '"preset"');
      addRow({ line, name: 'preset', scope: 'pint', kind: 'setting', badge: 'preset', value: String(data.preset), raw: `"preset": "${data.preset}"`, attrs: { preset: data.preset } });
    }
    const rules = data.rules && typeof data.rules === 'object' ? data.rules : {};
    for (const [rName, rVal] of Object.entries(rules)) {
      const line = findLine(text, `"${rName}"`);
      const vStr = typeof rVal === 'object' ? JSON.stringify(rVal) : String(rVal);
      autoloadItems.push({ line, group: 'pint.rules', name: rName, target: vStr, status: 'ok', detail: 'Laravel Pint style rule' });
      addRow({ line, name: rName, scope: 'pint.rules', kind: 'setting', badge: 'rule', value: vStr, raw: `"${rName}": ${vStr}`, attrs: { rule: rName, value: rVal } });
    }
    addHygiene('pint-preset', 'pint.json', 1, data.preset ? 'ok' : 'warning', data.preset ? `Preset "${data.preset}" configured.` : 'No explicit Pint preset specified.');
  } else {
    // PHPStan NEON
    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const kv = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/);
      if (kv) {
        const k = kv[1];
        const v = kv[2].trim();
        const rf = [];
        if (k === 'level' && (v === '0' || v === '1')) {
          rf.push(addFinding('warning', 'low-phpstan-level', 'level', i + 1, `PHPStan level ${v} catches very few type errors; consider level 5 or higher.`));
        }
        addRow({ line: i + 1, name: k, scope: 'phpstan', kind: 'setting', badge: 'neon', value: v || '(section)', raw: rawLine, attrs: { key: k, value: v }, rowFindings: rf });
        if (k === 'level') addHygiene('phpstan-level', 'level', i + 1, rf.length ? 'warning' : 'ok', rf.length ? rf[0].message : `PHPStan analysis level ${v}`);
      }
    }
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    meta: { format, fileName },
    totalLines,
    rows,
    packageItems,
    autoloadItems,
    hygieneItems,
    findings,
    stats: {
      rowCount: rows.length,
      packageCount: packageItems.length,
      autoloadCount: autoloadItems.length,
      hygieneCount: hygieneItems.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# Laravel & Composer Security Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    totalErrors += e.parsed.stats.findingErrors;
    totalWarnings += e.parsed.stats.findingWarnings;
  }
  out.push(`- Files audited: **${entries.length}**`);
  out.push(`- Static errors: **${totalErrors}**`);
  out.push(`- Static warnings: **${totalWarnings}**`, '');

  for (const e of entries) {
    const p = e.parsed;
    out.push(`## ${e.fileName} (${p.meta.format})`, '');
    out.push(`Entries: ${p.stats.rowCount} | Packages: ${p.stats.packageCount} | Autoload/Scripts: ${p.stats.autoloadCount} | Errors: ${p.stats.findingErrors} | Warnings: ${p.stats.findingWarnings}`, '');
    if (p.findings.length) {
      out.push('| Line | Severity | Rule | Target | Message |', '| ---: | --- | --- | --- | --- |');
      for (const f of p.findings) {
        out.push(`| ${f.line} | ${f.severity.toUpperCase()} | \`${f.rule}\` | \`${f.target}\` | ${f.message} |`);
      }
      out.push('');
    } else {
      out.push('No static findings reported.', '');
    }
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, leftParsed, rightName, rightParsed) {
  const mapOf = (p) => new Map(p.rows.map((r) => [`${r.scope}::${r.name}`, r]));
  const lMap = mapOf(leftParsed);
  const rMap = mapOf(rightParsed);
  const added = [];
  const removed = [];
  const changed = [];

  for (const [k, rv] of rMap.entries()) {
    if (!lMap.has(k)) added.push(rv);
    else if (lMap.get(k).value !== rv.value) changed.push({ left: lMap.get(k), right: rv });
  }
  for (const [k, lv] of lMap.entries()) {
    if (!rMap.has(k)) removed.push(lv);
  }

  const out = [
    `# Composer Config Diff: ${leftName} vs ${rightName}`,
    '',
    `- Added entries: **${added.length}**`,
    `- Removed entries: **${removed.length}**`,
    `- Changed entries: **${changed.length}**`,
    `- Findings: **${leftParsed.findings.length}** -> **${rightParsed.findings.length}**`,
    '',
  ];
  if (changed.length) {
    out.push('## Changed', '', '| Scope | Entry | Before | After |', '| --- | --- | --- | --- |');
    for (const c of changed) out.push(`| \`${c.left.scope}\` | \`${c.left.name}\` | \`${c.left.value}\` | \`${c.right.value}\` |`);
    out.push('');
  }
  if (added.length) {
    out.push('## Added', '', '| Scope | Entry | Value |', '| --- | --- | --- |');
    for (const a of added) out.push(`| \`${a.scope}\` | \`${a.name}\` | \`${a.value}\` |`);
    out.push('');
  }
  if (removed.length) {
    out.push('## Removed', '', '| Scope | Entry | Value |', '| --- | --- | --- |');
    for (const r of removed) out.push(`| \`${r.scope}\` | \`${r.name}\` | \`${r.value}\` |`);
    out.push('');
  }
  return out.join('\n');
}

function buildInventoryCsv(parsed) {
  const header = ['line', 'kind', 'scope', 'name', 'value', 'risk', 'errors', 'warnings'];
  const lines = [header.join(',')];
  for (const r of parsed.rows) {
    lines.push([r.line, r.kind, r.scope, r.name, r.value, r.risk, r.errorCount, r.warningCount].map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# Laravel & Composer Inventory: ${fileName}`,
    '',
    `- Format: **${parsed.meta.format}**`,
    `- Entries: **${parsed.stats.rowCount}**`,
    `- Packages: **${parsed.stats.packageCount}**`,
    `- Errors: **${parsed.stats.findingErrors}**, Warnings: **${parsed.stats.findingWarnings}**`,
    '',
    '| Line | Type | Scope | Entry | Value | Risk |',
    '| ---: | --- | --- | --- | --- | --- |',
  ];
  for (const r of parsed.rows) {
    out.push(`| ${r.line} | \`${r.badge}\` | \`${r.scope}\` | \`${r.name}\` | \`${r.value}\` | ${r.risk} |`);
  }
  return `${out.join('\n')}\n`;
}

module.exports = {
  parseComposerConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
};
