"""One-off migration: make legacy portal stylesheets theme-aware.

Hex colours become `var(--lgc-xxxxxx, #xxxxxx)` for text colour and
`var(--lgb-xxxxxx, #xxxxxx)` for every other property, so the original light
values remain the fallback and src/portal/legacy-bridge.css only defines dark
overrides. `.dash-app` (the old shell root) becomes `.dash-legacy` (the new
shell's legacy content wrapper). Safe to re-run: already-wrapped colours are skipped.
"""
import re
import sys

HEX = re.compile(r'(?<![\w(-])#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?![^(]*\))')
DECL = re.compile(r'([\w-]+)(\s*:\s*)([^;{}]*)')

def norm(h):
    h = h.lower()
    return ''.join(c * 2 for c in h) if len(h) == 3 else h

def convert_value(prop, value):
    prefix = 'lgc' if prop.lower() == 'color' else 'lgb'
    if 'var(--lg' in value:
        return value
    return HEX.sub(lambda m: f'var(--{prefix}-{norm(m.group(1))}, #{norm(m.group(1))})', value)

def convert(css):
    css = css.replace('.dash-app', '.dash-legacy')
    # The old shell layout rules are replaced by the new PortalShell.
    css = css.replace('.dash-legacy{min-height:100vh;display:grid;grid-template-columns:240px minmax(0,1fr);background:var(--portal-bg)}', '')
    css = css.replace('.dash-legacy{grid-template-columns:minmax(0,1fr)}', '')
    css = css.replace("font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;", '')
    css = css.replace(';color-scheme:light}', '}')
    def repl(match):
        prop, sep, value = match.groups()
        if prop.startswith('--') or '#' not in value:
            return match.group(0)
        return prop + sep + convert_value(prop, value)
    # Only touch declaration blocks (text between { and }).
    return re.sub(r'\{([^{}]*)\}', lambda block: '{' + DECL.sub(repl, block.group(1)) + '}', css)

for path in sys.argv[1:]:
    with open(path, encoding='utf-8') as handle:
        source = handle.read()
    result = convert(source)
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(result)
    print(path, 'converted')
