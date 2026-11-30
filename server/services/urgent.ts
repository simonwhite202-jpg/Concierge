// Questions that should show the property's urgent contact route immediately,
// whatever the guide says. Deliberately broad: a false positive only shows a phone number.
const URGENT = [
  /\b(fire alarm|smoke|burning|flames?|on fire)\b/,
  /\bgas\b|carbon monoxide|\bco alarm\b/,
  /\bflood(ing|ed)?\b|\bleak(ing)?\b|burst pipe|water (everywhere|pouring)/,
  /\b(injur(ed|y)|bleeding|unconscious|ambulance|emergency|accident)\b/,
  /locked out|can'?t get in|lost (the )?keys?/,
  /no (power|electricity|heat|heating|water)\b|power cut|electric(al)? shock|sparks?\b/,
  /alarm (is )?(going off|sounding|beeping)/,
];

export const isUrgent = (q: string) => URGENT.some((r) => r.test(q.toLowerCase()));
