import { describe, expect, it } from 'vitest'
import { formatYear, inEra, parseDisplayYear, sourceColor, SLOT, yearFromBp } from '@/lib/viz'
import { safeDoiUrl } from '@/components/report/Matches'
import { checkFile } from '@/pages/UploadPage'

describe('viz helpers', () => {
  it('converts BP to calendar years and formats them', () => {
    expect(yearFromBp(1050)).toBe(900)
    expect(formatYear(900)).toBe('900 CE')
    expect(formatYear(-1157)).toBe('1,157 BCE')
  })
  it('parses display years both ways', () => {
    expect(parseDisplayYear(formatYear(-2141))).toBe(-2141)
    expect(parseDisplayYear(formatYear(1050))).toBe(1050)
    expect(parseDisplayYear(null)).toBeNull()
  })
  it('buckets years into eras', () => {
    expect(inEra(900, 'medieval')).toBe(true)
    expect(inEra(-1157, 'bronze')).toBe(true)
    expect(inEra(-1157, 'medieval')).toBe(false)
    expect(inEra(null, 'all')).toBe(true)
  })
  it('keeps source colours fixed to the entity, not the rank', () => {
    expect(sourceColor('EEF')).toBe(SLOT.blue)
    expect(sourceColor('Steppe')).toBe(SLOT.orange)
  })
})

describe('safeDoiUrl', () => {
  it('allows only https doi.org links', () => {
    expect(safeDoiUrl('https://doi.org/10.1038/s41586-020-2688-8')).toBe('https://doi.org/10.1038/s41586-020-2688-8')
    expect(safeDoiUrl('javascript:alert(1)')).toBeNull()
    expect(safeDoiUrl('http://doi.org/10.1/x')).toBeNull()
    expect(safeDoiUrl('https://doi.org.evil.example/x')).toBeNull()
    expect(safeDoiUrl(undefined)).toBeNull()
  })
})

describe('checkFile', () => {
  const file = (body: string, name = 'raw.txt') => new File([body], name, { type: 'text/plain' })
  it('accepts AncestryDNA- and 23andMe-shaped exports', async () => {
    expect(await checkFile(file('#AncestryDNA\nrsid\tchromosome\tposition\tallele1\tallele2\nrs1\t1\t100\tA\tG\n'))).toBeNull()
    expect(await checkFile(file('# 23andMe\n# rsid\tchromosome\tposition\tgenotype\nrs1\t1\t100\tAG\ni700\t1\t200\tCC\n'))).toBeNull()
  })
  it('rejects zips, empty files and non-genotype text', async () => {
    expect(await checkFile(file('PK', 'dna.zip'))).toMatch(/Unzip/)
    expect(await checkFile(file(''))).toMatch(/empty/)
    expect(await checkFile(file('hello\nworld\n'))).toMatch(/doesn’t look like/)
  })
})
