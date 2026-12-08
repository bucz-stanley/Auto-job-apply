/**
 * The countries a phone dial code belongs to, for a "country code" list that names countries and not codes
 * ("United States", with no "+1" in the row). Only the common codes: a code not listed here has no alternate
 * and the list is left to the person. The candidate's own country is tried first when the code is shared.
 */
export const DIAL_CODE_COUNTRIES: Readonly<Record<string, readonly string[]>> = {
  "+1": ["United States", "Canada"],
  "+7": ["Russia", "Kazakhstan"],
  "+20": ["Egypt"],
  "+27": ["South Africa"],
  "+30": ["Greece"],
  "+31": ["Netherlands"],
  "+32": ["Belgium"],
  "+33": ["France"],
  "+34": ["Spain"],
  "+36": ["Hungary"],
  "+39": ["Italy"],
  "+40": ["Romania"],
  "+41": ["Switzerland"],
  "+43": ["Austria"],
  "+44": ["United Kingdom"],
  "+45": ["Denmark"],
  "+46": ["Sweden"],
  "+47": ["Norway"],
  "+48": ["Poland"],
  "+49": ["Germany"],
  "+52": ["Mexico"],
  "+54": ["Argentina"],
  "+55": ["Brazil"],
  "+56": ["Chile"],
  "+57": ["Colombia"],
  "+61": ["Australia"],
  "+64": ["New Zealand"],
  "+65": ["Singapore"],
  "+81": ["Japan"],
  "+82": ["South Korea"],
  "+86": ["China"],
  "+90": ["Turkey"],
  "+91": ["India"],
  "+351": ["Portugal"],
  "+352": ["Luxembourg"],
  "+353": ["Ireland"],
  "+358": ["Finland"],
  "+972": ["Israel"],
};

/** The country names a dial code may be listed under, the candidate's own country first when it is one of them. */
export function countriesForDialCode(code: string, ownCountry: string): string[] {
  const names = [...(DIAL_CODE_COUNTRIES[code] ?? [])];
  const own = names.findIndex((n) => ownCountry.toLowerCase().includes(n.toLowerCase()));
  if (own > 0) names.unshift(...names.splice(own, 1));
  return names;
}
