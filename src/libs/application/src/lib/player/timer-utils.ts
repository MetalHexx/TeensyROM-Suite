/**
 * Timer utility functions for parsing playLength metadata.
 *
 * Supports standard time formats:
 * - "MM:SS" format (e.g., "3:45" → 225000ms)
 * - "H:MM:SS" format (e.g., "1:02:30" → 3750000ms)
 * - Either format with a decimal fraction on the seconds, as in the API's .NET time strings
 *   (e.g., "00:00:13.8690000" → 13869ms)
 *
 * Invalid formats return 0ms for graceful handling.
 */

/**
 * Parse playLength string to milliseconds.
 *
 * @param playLength - Time string in "MM:SS" or "H:MM:SS" format; only the seconds may carry a
 *   decimal fraction
 * @returns Duration rounded to the nearest millisecond, or 0 if invalid format
 *
 * @example
 * parsePlayLength("3:45")      // → 225000 (3 minutes 45 seconds)
 * parsePlayLength("1:02:30")   // → 3750000 (1 hour 2 minutes 30 seconds)
 * parsePlayLength("00:00:13.8690000") // → 13869 (13.869 seconds)
 * parsePlayLength("invalid")   // → 0 (invalid format)
 * parsePlayLength("")          // → 0 (empty string)
 */
export function parsePlayLength(playLength: string): number {
  // Handle empty or invalid input
  if (!playLength || typeof playLength !== 'string') {
    return 0;
  }

  // Trim whitespace
  const trimmed = playLength.trim();
  if (!trimmed) {
    return 0;
  }

  // Split by colon
  const parts = trimmed.split(':');

  // Invalid format (less than 2 parts or more than 3 parts)
  if (parts.length < 2 || parts.length > 3) {
    return 0;
  }

  try {
    const numbers = parts.map((part, index) => {
      // Digits only, except that the seconds (always the last part) may carry a fraction
      const isSeconds = index === parts.length - 1;
      const pattern = isSeconds ? /^\d+(\.\d+)?$/ : /^\d+$/;
      if (!pattern.test(part.trim())) {
        throw new Error('Invalid number format');
      }
      const num = Number(part);
      // Check for valid number
      if (isNaN(num) || num < 0) {
        throw new Error('Invalid number');
      }
      return num;
    });

    let totalSeconds = 0;

    if (numbers.length === 2) {
      // MM:SS format
      const [minutes, seconds] = numbers;
      totalSeconds = minutes * 60 + seconds;
    } else {
      // H:MM:SS format
      const [hours, minutes, seconds] = numbers;
      totalSeconds = hours * 3600 + minutes * 60 + seconds;
    }

    // Convert seconds to milliseconds
    return Math.round(totalSeconds * 1000);
  } catch {
    // Invalid number parsing
    return 0;
  }
}
