const ts = require('typescript');
const fs = require('fs');
const path = require('path');

const HOOKS = /^use[A-Z]/;
let issues = 0;

function checkNode(fnNode, source, fileName) {
  // 收集该函数体内的直接子语句（跳过嵌套函数）
  const body = fnNode.body;
  if (!body || !ts.isBlock(body)) return;
  let earlyReturnSeen = false;
  for (const stmt of body.statements) {
    // hook 调用出现在提前 return 之后？
    if (earlyReturnSeen) {
      const calls = [];
      const walk = (n) => {
        if (ts.isCallExpression(n)) {
          const expr = n.expression;
          const name = ts.isIdentifier(expr) ? expr.text : (ts.isPropertyAccessExpression(expr) ? expr.name.text : '');
          if (HOOKS.test(name)) calls.push(name);
        }
        if (ts.isVariableStatement(stmt)) {
          // handled below
        }
        ts.forEachChild(n, walk);
      };
      // 只看语句直接层，不进入嵌套函数
      const scan = (n) => {
        if (ts.isCallExpression(n)) {
          const expr = n.expression;
          const name = ts.isIdentifier(expr) ? expr.text : (ts.isPropertyAccessExpression(expr) ? expr.name.text : '');
          if (HOOKS.test(name)) calls.push(name);
        }
        if (!ts.isFunctionDeclaration(n) && !ts.isFunctionExpression(n) && !ts.isArrowFunction(n) && !ts.isMethodDeclaration(n)) {
          ts.forEachChild(n, scan);
        }
      };
      scan(stmt);
      if (calls.length) {
        const { line } = source.getLineAndCharacterOfPosition(stmt.getStart());
        console.log(`${fileName}:${line + 1}  hook(s) [${[...new Set(calls)].join(',')}] 出现在提前 return 之后`);
        issues++;
      }
    }
    // 判断本语句是否为提前 return（if(x) return ... 或 return ...）
    if (ts.isIfStatement(stmt) && stmt.thenStatement && (ts.isReturnStatement(stmt.thenStatement) || ts.isBlock(stmt.thenStatement) && stmt.thenStatement.statements.some(ts.isReturnStatement))) {
      // 仅当条件不依赖 state 时也可能动态；保守起见 if+return 都算
      earlyReturnSeen = true;
    } else if (ts.isReturnStatement(stmt)) {
      earlyReturnSeen = true;
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (d.initializer && ts.isArrowFunction(d.initializer) && ts.isBlock(d.initializer.body)) {
          checkNode(d, source, fileName);
        }
      }
    } else if (ts.isFunctionDeclaration(stmt)) {
      checkNode(stmt, source, fileName);
    }
  }
}

function visit(node, source, fileName) {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || (ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)))) && node.body && ts.isBlock(node.body)) {
    checkNode(node, source, fileName);
  }
  ts.forEachChild(node, (n) => visit(n, source, fileName));
}

function processFile(f) {
  const source = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  visit(source, source, f.replace(process.cwd() + '/', ''));
}

function walkDir(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      walkDir(p);
    } else if (/\.tsx$/.test(entry.name)) {
      processFile(p);
    }
  }
}

walkDir(path.join(process.cwd(), 'src'));
console.log(issues === 0 ? 'OK: 未发现 hooks 顺序问题' : `\n共 ${issues} 处问题`);
