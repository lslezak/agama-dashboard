/**
 * Translation wrapper (SPECIFICATION.md §5.2). Every UI string goes through `t()`. Only English
 * ships in v1, so this is an identity function for now; keeping the call sites makes adding a real
 * catalogue later a local change.
 *
 * `%s` placeholders are replaced in order by the extra arguments.
 */
export function t(text: string, ...args: (string | number)[]): string {
  let index = 0;
  return text.replace(/%s/g, () => {
    const value = args[index++];
    return value === undefined ? "%s" : String(value);
  });
}
