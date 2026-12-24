/** Lowercase without Vietnamese marks: "Cầu Giấy" becomes "cau giay". */
export function toPlainText(text: string): string {
  return (
    text
      // Splits "ầ" into "a" and its marks, which are then removed
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      // "đ" is a letter of its own, not a "d" with a mark
      .replaceAll('đ', 'd')
  );
}
