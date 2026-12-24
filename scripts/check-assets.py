"""Check page-weight and upkeep rules that check-links.py does not cover.

Run from the repo root. Prints one line per rule with how many things it looked
at, then every problem. Exit code 1 if there is a problem, or if a rule found
nothing to look at (a rule that inspects nothing has not passed).
"""
import re
import struct
import subprocess
import sys

tracked = [f for f in subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True)
           .stdout.split('\n') if f]
# build-legal.js holds the templates of the generated legal pages, so a bad tag
# there comes back on the next build even when the pages themselves are right.
PAGES = [f for f in tracked if f.endswith('.html')] + ['scripts/build-legal.js']

problems = []


def read(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


def report(rule, looked_at):
    print('%s: %d checked' % (rule, looked_at))
    if looked_at == 0:
        problems.append('%s: nothing to check, the rule did not run' % rule)


def check_logo():
    """Pages use a resized logo, and each logo-N.png really is N x N."""
    count = 0
    for f in PAGES:
        for n, line in enumerate(read(f).split('\n'), 1):
            for name in re.findall(r'''(?:href|src)="assets/images/(logo[^"?]*\.png)''', line):
                count += 1
                size = re.fullmatch(r'logo-(\d+)\.png', name)
                if not size:
                    problems.append('%s:%d uses the full-size %s' % (f, n, name))
                    continue
                with open('assets/images/' + name, 'rb') as fh:
                    head = fh.read(24)
                want = int(size.group(1))
                if head[:8] != b'\x89PNG\r\n\x1a\n' or struct.unpack('>II', head[16:24]) != (want, want):
                    problems.append('%s is not a %dx%d PNG' % (name, want, want))
    report('logo size', count)


def check_css_version():
    """styles.css carries a ?v= everywhere, and it is the same one."""
    count = 0
    versions = {}
    for f in PAGES:
        for n, line in enumerate(read(f).split('\n'), 1):
            for query in re.findall(r'href="assets/css/styles\.css([^"]*)"', line):
                count += 1
                version = re.fullmatch(r'\?v=(\d+)', query)
                if not version:
                    problems.append('%s:%d loads styles.css without a ?v= version' % (f, n))
                    continue
                versions.setdefault(version.group(1), []).append(f)
    if len(versions) > 1:
        problems.append('styles.css has different versions: %s' % versions)
    report('styles.css version', count)


def check_workflow_curl():
    """A curl call in a workflow has a time limit and retries."""
    count = 0
    for f in tracked:
        if not f.startswith('.github/workflows/'):
            continue
        for n, line in enumerate(read(f).split('\n'), 1):
            if line.lstrip().startswith('#') or not re.search(r'\bcurl\s', line):
                continue
            count += 1
            for flag in ('--max-time', '--retry'):
                if not re.search(flag + r'\s+\d', line):
                    problems.append('%s:%d curl has no %s' % (f, n, flag))
    report('workflow curl', count)


def check_workflow_coverage():
    """Every check script is run by site-checks.yml."""
    workflow = '.github/workflows/site-checks.yml'
    runs = []
    if workflow in tracked:
        runs = re.findall(r'^\s*run: \S+ (scripts/\S+)\s*$', read(workflow), re.M)
    checks = [f for f in tracked if re.fullmatch(r'scripts/(check|test|audit)-[^/]+', f)]
    for f in checks:
        if f not in runs:
            problems.append('%s is not run by %s' % (f, workflow))
    report('checks run by the workflow', len(checks))


def check_deleted():
    """A path in DELETED_FILES.md is gone, and nothing else mentions it."""
    ledger = 'DELETED_FILES.md'
    paths = re.findall(r'^\| `([^`]+)` \|', read(ledger), re.M)
    for p in paths:
        if p in tracked:
            problems.append('%s is listed in %s but still tracked' % (p, ledger))
        found = subprocess.run(['git', 'grep', '-lF', '-e', p], capture_output=True, text=True)
        if found.returncode not in (0, 1):  # 1 is "no match"
            raise RuntimeError('git grep failed: ' + found.stderr)
        for f in found.stdout.split('\n'):
            if f and f != ledger:
                problems.append('%s still mentions the deleted %s' % (f, p))
    report('deleted files', len(paths))


def check_published():
    """Files under assets/ and demo/ are used by a page or kept off the site."""
    # Published although no page uses them. Removing them is the owner's decision.
    known_unused = {'assets/images/logo.png', 'assets/images/logo.svg', 'assets/images/og-image.svg'}
    excluded = re.findall(r'^  - (\S+)\s*$', read('_config.yml'), re.M)
    used = set()
    for f in PAGES:
        text = re.sub(r'<!--.*?-->', '', read(f), flags=re.S)
        for ref in re.findall(r'(?:href|src|poster|content|data-qr)="([^"]+)"', text):
            used.add(re.sub(r'^https://chronos-timekeeping\.com/', '', ref).split('?')[0])
    files = [f for f in tracked if f.startswith(('assets/', 'demo/'))]
    for f in files:
        is_excluded = any(f == e or f.startswith(e + '/') for e in excluded)
        if is_excluded and f in used:
            problems.append('%s is used by a page but excluded in _config.yml' % f)
        if not is_excluded and f not in used and f not in known_unused:
            problems.append('%s is published but no page uses it' % f)
    report('published files', len(files))


check_logo()
check_css_version()
check_workflow_curl()
check_workflow_coverage()
check_deleted()
check_published()

print('problems: %d' % len(problems))
for p in problems:
    print('  ' + p)
sys.exit(1 if problems else 0)
