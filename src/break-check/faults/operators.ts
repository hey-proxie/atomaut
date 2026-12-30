/** The operators: what each makes of one syntax node. PURE. */
import ts from "typescript";

import type { Edit, NamedDefault } from "../index/fault-making.types.ts";

const FLIPPED: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: "!==",
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "===",
  [ts.SyntaxKind.EqualsEqualsToken]: "!=",
  [ts.SyntaxKind.ExclamationEqualsToken]: "==",
  [ts.SyntaxKind.LessThanToken]: ">=",
  [ts.SyntaxKind.GreaterThanEqualsToken]: "<",
  [ts.SyntaxKind.GreaterThanToken]: "<=",
  [ts.SyntaxKind.LessThanEqualsToken]: ">",
};

/** A limit moved by one: the boundary value goes to the other side. */
const MOVED: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.LessThanToken]: "<=",
  [ts.SyntaxKind.LessThanEqualsToken]: "<",
  [ts.SyntaxKind.GreaterThanToken]: ">=",
  [ts.SyntaxKind.GreaterThanEqualsToken]: ">",
};

const AND = ts.SyntaxKind.AmpersandAmpersandToken;
const OR = ts.SyntaxKind.BarBarToken;
const LOGICAL = new Set([AND, OR, ts.SyntaxKind.QuestionQuestionToken]);
/** A key no options object has, so that a binding renamed to it always takes its default. */
const ABSENT = "__breakCheckAbsent__";
const SHOWN = 60;

/** `node` as a whole replaced by `text`, told as `words`. */
const replaced = (node: ts.Node, text: string, words: string): Edit => ({ anchor: node, from: node.getStart(), to: node.end, text, words });

/** The condition of `node`, an if, a ternary, or the left side of `&&` and `||`, inverted; a comparison has its own fault. */
export function conditionEdits(node: ts.Node): Edit[] {
  const condition = conditionOf(node);
  return condition === null || isComparison(condition) ? [] : [inverted(condition)];
}

function conditionOf(node: ts.Node): ts.Expression | null {
  if (ts.isIfStatement(node)) return node.expression;
  if (ts.isConditionalExpression(node)) return node.condition;
  const isLogical = ts.isBinaryExpression(node) && [AND, OR].includes(node.operatorToken.kind);
  return isLogical ? node.left : null;
}

const isComparison = (node: ts.Node): boolean => ts.isBinaryExpression(node) && FLIPPED[node.operatorToken.kind] !== undefined;

function inverted(condition: ts.Expression): Edit {
  const isNegated = ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken;
  const text = isNegated ? condition.operand.getText() : `!(${condition.getText()})`;
  return replaced(condition, text, `invert \`${shown(condition.getText())}\``);
}

/** `text` on one line and short enough to sit in a table cell. */
function shown(text: string): string {
  const line = text.replaceAll(/\s+/g, " ");
  return line.length > SHOWN ? `${line.slice(0, SHOWN - 1)}…` : line;
}

/** A comparison at `node` inverted, and its limit moved by one. */
export function comparisonEdits(node: ts.Node): Edit[] {
  if (!ts.isBinaryExpression(node)) return [];
  const { kind } = node.operatorToken;
  const whole = shown(node.getText());
  const flipped = operatorSwap(node, FLIPPED[kind], `invert \`${whole}\``);
  return [...flipped, ...operatorSwap(node, MOVED[kind], `move the limit: \`${node.operatorToken.getText()}\` to \`${MOVED[kind]}\` in \`${whole}\``)];
}

/** The operator of `node` replaced by `other`, when there is one, told as `words`. */
function operatorSwap(node: ts.BinaryExpression, other: string | undefined, words: string): Edit[] {
  const operator = node.operatorToken;
  return other === undefined ? [] : [{ anchor: node, from: operator.getStart(), to: operator.end, text: other, words }];
}

/** An early `return`, `throw` or `continue` under an `if` with no `else` at `node`, dropped. */
export function guardEdits(node: ts.Node): Edit[] {
  if (!ts.isIfStatement(node) || node.elseStatement !== undefined) return [];
  const exit = lastOf(node.thenStatement);
  if (exit === undefined || !isExit(exit)) return [];
  const dropped = replaced(node, "{}", `drop the guard \`if (${shown(node.expression.getText())})\``);
  return [{ ...dropped, anchor: exit }, { ...dropped, anchor: node.expression }];
}

const lastOf = (statement: ts.Statement): ts.Statement | undefined => (ts.isBlock(statement) ? statement.statements.at(-1) : statement);

const isExit = (statement: ts.Statement): boolean =>
  [ts.SyntaxKind.ReturnStatement, ts.SyntaxKind.ThrowStatement, ts.SyntaxKind.ContinueStatement].includes(statement.kind);

/** One operand of `&&`, `||` or `??` at `node` dropped. An operand that is itself a chain of the same operator is left to that chain. */
export function operandEdits(node: ts.Node): Edit[] {
  if (!ts.isBinaryExpression(node) || !LOGICAL.has(node.operatorToken.kind)) return [];
  const { left, right, operatorToken } = node;
  const isChain = (each: ts.Expression): boolean => ts.isBinaryExpression(each) && each.operatorToken.kind === operatorToken.kind;
  return ([[left, right], [right, left]] as const)
    .filter(([dropped]) => !isChain(dropped))
    .map(([dropped, kept]) => ({ ...replaced(node, kept.getText(), `drop \`${shown(dropped.getText())}\` from \`${operatorToken.getText()}\``), anchor: dropped }));
}

/** The last argument of the call at `node` dropped: of two or more, or the only one when the function is of this file and takes it as optional. */
export function argumentEdits(node: ts.Node): Edit[] {
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return [];
  const given = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
  const last = given.at(-1);
  if (last === undefined || ts.isSpreadElement(last) || !isDroppable(node, given.length)) return [];
  const before = given.at(-2);
  const from = before === undefined ? last.getStart() : before.end;
  const words = `drop the argument \`${shown(last.getText())}\` of \`${shown(node.expression.getText())}\``;
  return [{ anchor: last, from, to: last.end, text: "", words }];
}

/** Whether the last of the `count` arguments of `call` can be left out. */
const isDroppable = (call: ts.CallExpression | ts.NewExpression, count: number): boolean => count > 1 || hasOptionalFirst(call.getSourceFile(), call.expression.getText());

/** Whether the function `name` of `source` declares its first parameter optional or with a default. */
function hasOptionalFirst(source: ts.SourceFile, name: string): boolean {
  return source.statements.some((statement) => {
    if (!ts.isFunctionDeclaration(statement) || statement.name?.text !== name) return false;
    const [first] = statement.parameters;
    return (first?.questionToken ?? first?.initializer) !== undefined;
  });
}

const isNamedDefault = (node: ts.BindingElement): node is ts.BindingElement & NamedDefault =>
  node.initializer !== undefined && ts.isObjectBindingPattern(node.parent) && ts.isIdentifier(node.name);

/** The default of a destructured name at `node` made to apply always: the name is read under a key nothing has. */
export function bindingDefaultEdits(node: ts.Node): Edit[] {
  if (!ts.isBindingElement(node) || !isNamedDefault(node)) return [];
  const key = node.propertyName ?? node.name;
  const words = `always apply the default of \`${node.name.text}\``;
  return [{ anchor: node, context: node, from: key.getStart(), to: node.name.end, text: `${ABSENT}: ${node.name.text}`, words }];
}

/** The default of a parameter at `node` made to apply always: the body's first statement gives it again. */
export function parameterDefaultEdits(node: ts.Node): Edit[] {
  if (!ts.isParameter(node) || node.initializer === undefined || !ts.isIdentifier(node.name)) return [];
  const body = "body" in node.parent ? (node.parent.body as ts.ConciseBody | undefined) : undefined;
  if (body === undefined) return [];
  const name = node.name.getText();
  const kept = node.modifiers === undefined ? "" : ` this.${name} = ${name};`;
  return [givenAgain(node, body, `${name} = ${node.initializer.getText()};${kept}`)];
}

/** `body` with `again` run first, for the parameter `node`. */
function givenAgain(node: ts.ParameterDeclaration, body: ts.ConciseBody, again: string): Edit {
  const words = `always apply the default of \`${node.name.getText()}\``;
  if (!ts.isBlock(body)) return { anchor: node, from: body.getStart(), to: body.end, text: `{ ${again} return (${body.getText()}); }`, words };
  const after = body.getStart() + 1;
  return { anchor: node, from: after, to: after, text: ` ${again}`, words };
}

/** A boolean at `node` flipped, or a number moved by one. The text around it says whether it is new. */
export function literalEdits(node: ts.Node): Edit[] {
  const text = otherLiteral(node);
  if (text === null || isIndex(node)) return [];
  const words = `\`${node.getText()}\` to \`${text}\` in \`${shown(node.parent.getText())}\``;
  return [{ ...replaced(node, text, words), context: node.parent, isData: true }];
}

function otherLiteral(node: ts.Node): string | null {
  if (node.kind === ts.SyntaxKind.TrueKeyword) return "false";
  if (node.kind === ts.SyntaxKind.FalseKeyword) return "true";
  return ts.isNumericLiteral(node) ? String(Number(node.getText().replaceAll("_", "")) + 1) : null;
}

const isIndex = (node: ts.Node): boolean => ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node;

/** One member of an array literal at `node`, or one property of an object, dropped. */
export function memberEdits(node: ts.Node): Edit[] {
  if (ts.isArrayLiteralExpression(node)) return withoutEach(node.elements, "the list");
  return ts.isObjectLiteralExpression(node) ? withoutEach(node.properties, "the object") : [];
}

/** Each of `members` dropped with its comma, from what `from` calls them. */
function withoutEach(members: ts.NodeArray<ts.Node>, from: string): Edit[] {
  return members.map((member, at) => {
    const next = members[at + 1];
    const start = next === undefined && at > 0 ? members[at - 1].end : member.getStart();
    return { anchor: member, from: start, to: next?.getStart() ?? member.end, text: "", words: `drop \`${shown(member.getText())}\` from ${from}`, isData: true };
  });
}
