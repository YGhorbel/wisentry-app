/**
 * Chart axis helpers (issue #246 B9). A fixed 40px y-axis clipped large labels ("4000" drew as "000"), so the width
 * follows the widest label the axis can show.
 */

const numberFormat = new Intl.NumberFormat("en-US");

/** Axis tick text: thousands separators, one fixed locale so server and client draw the same label. */
export const axisNumber = (n: number) => numberFormat.format(n);

/** Rounds up to a nice tick (one significant digit), the most an auto axis will draw above the data. */
function niceCeil(max: number) {
  if (max <= 0) return 0;
  const mag = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / mag) * mag;
}

const CHAR_PX = 8; // a 12px tabular digit, with room for a comma
const PAD_PX = 12;
const MIN_PX = 40;

/** Pixel width for a y-axis showing `values` through `format`. */
export function yAxisWidth(values: readonly number[], format: (n: number) => string = axisNumber) {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return MIN_PX;
  const top = niceCeil(Math.max(...finite.map(Math.abs)));
  return Math.max(MIN_PX, format(top).length * CHAR_PX + PAD_PX);
}

/** Share tick text for the 0 to 100 visibility axis. */
export const axisPercent = (n: number) => `${n}%`;

/** Width for a 0 to 100% axis: "100%" needs 44px, so the old fixed 36px clipped it to "00%" (B10). */
export const PERCENT_AXIS_WIDTH = yAxisWidth([100], axisPercent);
