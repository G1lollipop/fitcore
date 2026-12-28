/**
 * What the index says about a work, from its credit in rag/data.
 * @typedef {{ title: string, authors: string[], license: string, year?: number }} Credit
 */

/**
 * The licences whose works this public repository may hold as cut passages: public domain and
 * Creative Commons without NoDerivatives. Non-commercial ones are allowed because the app is free,
 * without ads or income; if that ever changes, they have to go. Anything else stays out, also what
 * is not known.
 * @param {{ license?: string }} credit
 */
export const mayShip = ({ license }) =>
  /^(CC BY(-NC)?(-SA)? \d\.\d|Public domain \(US government\))$/.test(license ?? '')

/** @type {Record<string, string>} */
const SHORT = {
  'National Library of Medicine, MedlinePlus': 'MedlinePlus',
  'National Heart, Lung, and Blood Institute': 'NHLBI',
  'National Institute of Diabetes and Digestive and Kidney Diseases': 'NIDDK',
  'National Center for Complementary and Integrative Health': 'NCCIH',
  'Office of Disease Prevention and Health Promotion': 'ODPHP',
  'Headquarters, Department of the Army': 'US Army',
  'Food and Drug Administration': 'FDA',
}

/**
 * The title the coach and the app use. That of a page is often a plain word, "Body Weight" or "Flu":
 * with its publisher it says what it is, and no answer names it in passing (`usedWorks`).
 * @param {Credit} credit
 */
export const titleOf = ({ title, authors: [author], license }) =>
  license.startsWith('Public domain') ? `${title} (${SHORT[author] ?? author})` : title

/**
 * Whose a work is, and under which licence.
 * @param {Credit} credit
 */
export const bylineOf = ({ authors: [first, second, ...more], license }) =>
  `${more.length ? `${first} et al.` : second ? `${first} and ${second}` : first} · ${license}`
