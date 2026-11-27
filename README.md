# Laravel & Composer Viewer for VS Code

Inspect `composer.json`, `composer.lock`, `phpunit.xml`, `phpunit.xml.dist`, `pint.json` and `phpstan.neon` files in VS Code without running `php`, `composer` or `artisan`. PHP and Laravel projects often pick up `secure-http: false`, wildcard `allow-plugins: true`, unpinned `*` or `dev-main` dependencies, abandoned lockfile packages, insecure `http://` repository URLs, or hardcoded `APP_KEY` and database passwords in `phpunit.xml`. This extension parses those configs statically in plain JavaScript with zero network or subprocess calls.

![Laravel & Composer Viewer showing package dependencies, PSR-4 autoload mappings and security hygiene findings](images/screenshot.png)

## What it opens

- `composer.json`: PHP constraint, `require`, `require-dev`, PSR-4 and classmap `autoload` mappings, `scripts`, `repositories`, `minimum-stability`, `allow-plugins`, and `config` flags.
- `composer.lock`: locked runtime and dev packages, versions, license list, dist URLs, PHP requirements, and abandoned package flags.
- `phpunit.xml` and `phpunit.xml.dist`: testsuites, coverage directories, and `<env>` / `<server>` variables.
- `pint.json` and `phpstan.neon` / `phpstan.neon.dist`: Laravel Pint preset and rules, or PHPStan analysis level and scan paths.
- Any matching file via the Command Palette or Explorer context menu, with nothing to install and zero cloud or CLI calls.

## The free part

- Summary bar: shows format (`Composer Manifest`, `Composer Lockfile`, `PHPUnit Config`, `Laravel Pint`, or `PHPStan Config`), line count, total entries, packages, autoload/script items, hygiene checks, and static findings.
- Entries table: lists every package, autoload namespace, script, repository, testsuite, env variable, or rule with scope, value, and finding status.
- Packages view: compares `require`, `require-dev`, locked versions, licenses, and abandoned status on one screen.
- Autoload & Scripts view: lists PSR-4 namespaces, file loaders, Composer lifecycle scripts, and PHPUnit suites side by side.
- Security Hygiene view: flags `secure-http: false`, wildcard `allow-plugins: true`, unpinned `*` or `dev-main` constraints, `http://` repositories, abandoned packages, and hardcoded `APP_KEY` or password values.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown security and dependency hygiene audit for one file or a folder, compare two Composer or Laravel config files in Markdown, or export Markdown and CSV inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Large Laravel applications have hundreds of lines across `composer.json`, `composer.lock` and `phpunit.xml`, making it easy to overlook a `secure-http: false` flag, an abandoned package, or a real secret pasted into a test config. A local inspector puts the packages, autoloads and static findings in one table.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-laravel-composer-viewer/](https://vscode.zovo.one/extensions/zovo-laravel-composer-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
