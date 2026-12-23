import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { IndividualMatch, Publication } from '@/types/report'

/** Only https DOI links are rendered as links (defence in depth). */
function safeDoiUrl(url: string | null | undefined): string | null {
  return url && url.startsWith('https://doi.org/') ? url : null
}

function PublicationCell({ pub }: { pub: Publication | null | undefined }) {
  if (!pub) return <span className="text-muted-foreground">—</span>
  const href = safeDoiUrl(pub.url)
  if (!href) return <span title={pub.code}>{pub.citation}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`${pub.code} — opens the journal article`}
      className="text-primary underline-offset-4 hover:underline"
    >
      {pub.citation}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

export function IndividualMatches({
  matches,
}: {
  matches: IndividualMatch[]
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top Individual Matches</CardTitle>
      </CardHeader>
      <CardContent>
        {matches.length === 0 ? (
          <p className="text-sm text-muted-foreground">No matches.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">Rank</TableHead>
                <TableHead>Genetic ID</TableHead>
                <TableHead>Population</TableHead>
                <TableHead className="text-right">ASD</TableHead>
                <TableHead className="text-right">SNPs</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Source</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {matches.map((m) => (
                <TableRow key={m.genetic_id}>
                  <TableCell className="text-right">{m.rank}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {m.genetic_id}
                  </TableCell>
                  <TableCell>{m.population}</TableCell>
                  <TableCell className="text-right">
                    {m.asd.toFixed(4)}
                  </TableCell>
                  <TableCell className="text-right">
                    {m.snps_compared.toLocaleString()}
                  </TableCell>
                  <TableCell>{m.date_display}</TableCell>
                  <TableCell>{m.political_entity}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <PublicationCell pub={m.publication} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
