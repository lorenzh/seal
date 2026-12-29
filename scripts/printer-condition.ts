type Lookup = (setting: string) => unknown;

/**
 * Reads the conditions that Prusa's profiles use instead of a list of printers. That is a small part of
 * Orca's language: comparisons with `and` between them. Anything else is an error, so that no profile
 * ends up with the wrong printers.
 */
export function printerCondition(condition: string): (lookup: Lookup) => boolean {
  const terms = condition.split(/ and /).map((term) => readTerm(term.trim()));
  return (lookup) => terms.every((term) => term(lookup));
}

function readTerm(term: string): (lookup: Lookup) => boolean {
  const [, setting = '', index, operator, value = ''] =
    /^([a-z_]+)(?:\[(\d+)\])?(?:(==|=~|!~)(.+))?$/.exec(term) ?? [];
  const read = (lookup: Lookup) => {
    const found = lookup(setting);
    return String((Array.isArray(found) ? found[Number(index ?? 0)] : found) ?? '');
  };
  if (setting && !operator) return (lookup) => read(lookup) === '1';
  if (operator === '==' && /^[\d.]+$/.test(value)) {
    return (lookup) => Number(read(lookup)) === Number(value);
  }
  const [, pattern] = /^\/(.*)\/$/.exec(value) ?? [];
  if (pattern === undefined) throw new Error(`The condition "${term}" is not known`);
  // Orca's expressions have to match the whole text.
  const expression = new RegExp(`^(?:${pattern})$`, 's');
  return (lookup) => expression.test(read(lookup)) === (operator === '=~');
}
