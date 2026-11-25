import ts from "typescript";

export function verifyRecoverySource(source, incident, action) {
  const reject = () => { throw new Error("Candidate source must export a pure recoveryFor function for one incident and action."); };
  if (typeof source !== "string" || source.length > 1200) reject();
  const file = ts.createSourceFile("recovery-policy.ts", source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length || file.statements.length !== 1) reject();
  const fn = file.statements[0];
  if (!ts.isFunctionDeclaration(fn) || fn.name?.text !== "recoveryFor" ||
      fn.modifiers?.length !== 1 || fn.modifiers[0].kind !== ts.SyntaxKind.ExportKeyword ||
      fn.asteriskToken || fn.typeParameters || fn.parameters.length !== 1) reject();
  const parameter = fn.parameters[0];
  if (!ts.isIdentifier(parameter.name) || parameter.name.text !== "incident" ||
      parameter.type?.kind !== ts.SyntaxKind.StringKeyword || parameter.dotDotDotToken ||
      parameter.questionToken || parameter.initializer || parameter.modifiers?.length) reject();
  if (fn.type && (!ts.isUnionTypeNode(fn.type) || fn.type.types.length !== 2 ||
      fn.type.types[0].kind !== ts.SyntaxKind.StringKeyword || !ts.isLiteralTypeNode(fn.type.types[1]) ||
      fn.type.types[1].literal.kind !== ts.SyntaxKind.NullKeyword)) reject();
  const statements = fn.body?.statements;
  if (!statements || statements.length !== 1 || !ts.isReturnStatement(statements[0])) reject();
  const response = statements[0].expression;
  if (!response || !ts.isConditionalExpression(response) || !ts.isBinaryExpression(response.condition)) reject();
  const { left, right, operatorToken } = response.condition;
  if (!ts.isIdentifier(left) || left.text !== "incident" ||
      operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken ||
      !ts.isStringLiteral(right) || right.text !== incident ||
      !ts.isStringLiteral(response.whenTrue) || response.whenTrue.text !== action ||
      response.whenFalse.kind !== ts.SyntaxKind.NullKeyword) reject();
  return ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed }).printFile(file).trim() + "\n";
}
