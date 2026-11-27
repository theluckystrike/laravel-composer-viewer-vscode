'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseComposerConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('../src/composerview');
const { ComposerViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

describe('Laravel & Composer parser', () => {
  it('parses composer.json dependencies, autoloads, scripts and flags security issues', () => {
    const sample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'composer.json'));
    const parsed = parseComposerConfig(sample, 'composer.json');
    assert.equal(parsed.meta.format, 'Composer Manifest');
    assert.ok(parsed.stats.packageCount >= 5);
    assert.ok(parsed.stats.autoloadCount >= 3);
    const rules = parsed.findings.map((f) => f.rule);
    assert.ok(rules.includes('unpinned-constraint'));
    assert.ok(rules.includes('insecure-repo-url'));
    assert.ok(rules.includes('secure-http-disabled'));
    assert.ok(rules.includes('wildcard-allow-plugins'));
    assert.ok(rules.includes('dev-minimum-stability'));
  });

  it('parses composer.lock abandoned packages and insecure dist URLs', () => {
    const lock = JSON.stringify({
      packages: [
        { name: 'swiftmailer/swiftmailer', version: 'v6.3.0', license: ['MIT'], abandoned: 'symfony/mailer', dist: { url: 'http://mirror.local/swift.zip' } },
      ],
      'packages-dev': [
        { name: 'phpunit/phpunit', version: '11.0.0', license: ['BSD-3-Clause'], dist: { url: 'https://api.github.com/phpunit.zip' } },
      ],
    });
    const parsed = parseComposerConfig(lock, 'composer.lock');
    assert.equal(parsed.meta.format, 'Composer Lockfile');
    assert.equal(parsed.stats.packageCount, 2);
    assert.ok(parsed.findings.some((f) => f.rule === 'abandoned-package'));
    assert.ok(parsed.findings.some((f) => f.rule === 'insecure-dist-url'));
  });

  it('parses phpunit.xml testsuites and flags hardcoded secrets', () => {
    const xml = '<phpunit><testsuites><testsuite name="Unit"/></testsuites><php><env name="APP_KEY" value="base64:realSecretKeyValue1234567890="/></php></phpunit>';
    const parsed = parseComposerConfig(xml, 'phpunit.xml');
    assert.equal(parsed.meta.format, 'PHPUnit Config');
    assert.ok(parsed.findings.some((f) => f.rule === 'hardcoded-phpunit-secret'));
  });

  it('supports view model filtering, audit, diff and CSV/Markdown exports', () => {
    const sample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'composer.json'));
    const parsed = parseComposerConfig(sample, 'composer.json');
    const vm = new ComposerViewModel(parsed, 'composer.json', sample.length);
    assert.equal(vm.totalCount(), parsed.rows.length);
    assert.ok(vm.setFilter({ kind: 'findings' }) >= 4);
    assert.ok(vm.detail(1));

    const audit = buildAuditMarkdown([{ fileName: 'composer.json', parsed }]);
    assert.ok(audit.includes('# Laravel & Composer Security Audit'));
    const clean = parseComposerConfig(JSON.stringify({ require: { php: '^8.3' }, config: { 'secure-http': true } }), 'composer.json');
    const diff = buildDiffMarkdown('composer.json', parsed, 'clean.json', clean);
    assert.ok(diff.includes('# Composer Config Diff'));
    assert.ok(buildInventoryCsv(parsed).includes('line,kind,scope,name,value,risk,errors,warnings'));
    assert.ok(buildInventoryMarkdown(parsed, 'composer.json').includes('# Laravel & Composer Inventory'));

    const html = editorHtml({ cspSource: 'vscode-webview:', script: 'a.js', styleUri: 'a.css', title: 'composer.json' });
    assert.ok(html.includes('Content-Security-Policy'));
    assert.ok(csp('vscode-webview:', 'n1').includes("default-src 'none'"));
  });
});
