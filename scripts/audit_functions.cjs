// scripts/audit_functions.js
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const EXCLUDE = new Set(['node_modules', 'dist', '.git', 'reports', 'artifacts', 'coverage']);

function isSrc(file) { return ['.js', '.jsx', '.ts', '.tsx'].includes(path.extname(file)); }

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, {withFileTypes:true})) {
    if (EXCLUDE.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (isSrc(e.name)) out.push(full);
  }
}

function parseFile(file) {
  const txt = fs.readFileSync(file, 'utf8');
  const endpoints = [];
  const routeRegex = /router\.(get|post|put|delete)\s*\(\s*['"]([^'\"]+)['"]/g;
  let m;
  while ((m = routeRegex.exec(txt)) !== null) {
    endpoints.push({method: m[1].toUpperCase(), path: m[2]});
  }
  const authChecks = (txt.match(/req\.user|hasRole|isAdmin/g) || []).length;
  const sqlMatches = (txt.match(/\b(statement|query|run|all|get)\b/g) || []).length;
  const functions = (txt.match(/function\s+([A-Za-z0-9_]+)\s*\(/g) || []).map(s=>s.split(' ')[1].split('(')[0]);
  return {endpoints, authChecks, sqlCalls: sqlMatches, functionsCount: functions.length};
}

function main(){
  const files=[]; walk(ROOT, files);
  const report=[];
  files.forEach(f=>{
    const rel = path.relative(ROOT,f);
    const data = parseFile(f);
    report.push({file: rel, endpoints: data.endpoints, authChecks:data.authChecks, sqlCalls:data.sqlCalls, functions:data.functionsCount});
  });
  fs.mkdirSync('reports',{recursive:true});
  fs.writeFileSync('reports/API_ENDPOINT_AUDIT.md', '# API_ENDPOINT_AUDIT.md\n\n' + JSON.stringify(report, null, 2));
  console.log('API audit written');
}

main();
