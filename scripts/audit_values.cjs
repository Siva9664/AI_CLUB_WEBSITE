// scripts/audit_values.js
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const EXCLUDE = new Set(['node_modules', 'dist', '.git', 'reports', 'artifacts', 'coverage']);

function isSrc(file) { return ['.js', '.jsx', '.ts', '.tsx', '.json', '.env'].includes(path.extname(file)); }

function walk(dir, out) { for (const e of fs.readdirSync(dir, {withFileTypes:true})) { if (EXCLUDE.has(e.name)) continue; const full = path.join(dir, e.name); if (e.isDirectory()) walk(full, out); else if (isSrc(e.name)) out.push(full); } }

function extractValues(file) {
  const txt = fs.readFileSync(file, 'utf8');
  const env = [];
  const consts = [];
  // env vars via process.env.xxx or dotenv config
  const envMatches = txt.match(/process\.env\.([A-Z0-9_]+)/g) || [];
  envMatches.forEach(m=>{ env.push(m.split('.')[2]); });
  // const declarations with literal defaults
  const constMatches = txt.match(/const\s+([A-Za-z0-9_]+)\s*=\s*([^;\n]+)/g) || [];
  constMatches.forEach(m=>{ const parts = m.split('='); consts.push({name: parts[0].replace('const','').trim(), value: parts[1].trim()}); });
  return {env, consts};
}

function main(){
  const files=[]; walk(ROOT, files);
  const report=[];
  files.forEach(f=>{
    const rel=path.relative(ROOT,f);
    const vals=extractValues(f);
    report.push({path:rel, envVars:vals.env, constants:vals.consts});
  });
  fs.mkdirSync('reports',{recursive:true});
  fs.writeFileSync('reports/VARIABLE_AND_VALUE_AUDIT.md', '# VARIABLE_AND_VALUE_AUDIT.md\n\n' + JSON.stringify(report, null, 2));
  console.log('Variable audit written');
}

main();
