import { roundCurrency } from '../services/financialCalculations';

export function calculateRecordAmount(expression: string): number | null {
  const input = expression.trim();
  const number = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)/y;
  const operator = /\s*([+\-*/])\s*/y;
  const readNumber = (position: number) => {
    number.lastIndex = position;
    return number.exec(input);
  };
  const first = readNumber(0);
  if (!first) return null;

  let total = 0;
  let term = Number(first[0]);
  let position = number.lastIndex;
  while (position < input.length) {
    operator.lastIndex = position;
    const op = operator.exec(input)?.[1];
    if (!op) return null;
    const operand = readNumber(operator.lastIndex);
    if (!operand) return null;
    const next = Number(operand[0]);
    position = number.lastIndex;
    if (op === '*') term *= next;
    else if (op === '/') term /= next;
    else {
      total += term;
      term = op === '+' ? next : -next;
    }
  }
  const rounded = roundCurrency(total + term);
  return Number.isFinite(rounded) ? rounded : null;
}
