export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name);

/**
 * Many programs export every invoice twice: the data as "123.xml" and a picture for people as "123.pdf". Reading the data
 * first shows which pictures are not needed.
 */
export function dataFirst<T extends { name: string }>(files: T[]): T[] {
  return [...files].sort((a, b) => Number(isPdfName(a.name)) - Number(isPdfName(b.name)));
}

/** The name that the data of a picture has: "123.xml" for "123.pdf". */
export const dataNameOf = (name: string): string => name.replace(/\.pdf$/i, '.xml');
