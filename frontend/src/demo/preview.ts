// Tiny excerpt of the synthetic sample report (src/demo/sample-report.json)
// for the landing-page preview, so the home page doesn't bundle the full
// sample. Ancient individuals/papers are real AADR metadata; the "you"
// figures are invented.
export const PREVIEW = {
  admixture: [
    { key: 'Steppe', value: 0.412 },
    { key: 'EEF', value: 0.379 },
    { key: 'WHG', value: 0.142 },
    { key: 'EHG', value: 0.031 },
    { key: 'Iran_N', value: 0.027 },
    { key: 'Levant_N', value: 0.009 },
  ],
  y: 'I1',
  mt: 'H1',
  matches: [
    { population: 'Norway Viking', date: '900 CE', place: 'Norway', citation: 'Margaryan et al. 2020' },
    { population: 'Netherlands Medieval Saxon', date: '1050 CE', place: 'Netherlands', citation: 'Gretzinger et al. 2022' },
    { population: 'England MBA', date: '1157 BCE', place: 'United Kingdom', citation: 'Olalde et al. 2018' },
  ],
} as const
