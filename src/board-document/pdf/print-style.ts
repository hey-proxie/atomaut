/**
 * How the printed edition looks: the stylesheet the PDF's intermediate HTML carries.
 */

export const PAGE_CSS = `
  /* TYPOGRAPHY IS WHERE THE TWO-PAGE BODY IS PAID FOR, not content.
     The body reached 910 words with every repetition removed and all evidence moved to the appendix;
     the next cut would have been a risk or a number, which the chairman's rules forbid. So the page is
     set tighter instead: 14mm margins and 10pt/1.42 rather than 18mm and 10.5pt/1.5. Still comfortably
     readable in print, and it buys roughly a third of a page. */
  @page { size: A4; margin: 14mm 14mm 13mm; }
  body { font: 10pt/1.42 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #16191d; }
  h1 { font-size: 20pt; margin: 0 0 2mm; letter-spacing: -0.01em; }
  h1 + p em, h1 + p { color: #5a6472; font-size: 9.5pt; margin: 0 0 6mm; }
  h2 { font-size: 12.5pt; margin: 6.5mm 0 2mm; padding-top: 2mm; border-top: 1.5px solid #16191d;
       break-after: avoid; }
  h3 { font-size: 10.5pt; margin: 4mm 0 1.5mm; break-after: avoid; }
  p, li { margin: 0 0 2mm; }
  ul, ol { margin: 0 0 3mm; padding-left: 5mm; }
  strong { font-weight: 650; }
  /* LET A LONG TABLE FLOW. break-inside:avoid pushes a table that will not fit ENTIRELY onto the next
     page, which on 8 September left page three as one heading and one paragraph with the appendix table
     stranded overleaf. Rows are individually short, so breaking between them costs a reader nothing and
     keeps the page full. The header repeats across the break.
     NO BACKTICKS IN THIS COMMENT: it lives inside a template literal, and a backtick here ends the
     string. CLAUDE.md records that exact defect twice, ten minutes apart; this is the third. */
  table { border-collapse: collapse; width: 100%; margin: 2mm 0 4mm; font-size: 9pt; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { text-align: left; border-bottom: 1.2px solid #16191d; padding: 1.3mm 2mm; vertical-align: top; }
  td { border-bottom: 0.4px solid #ccd2da; padding: 1.3mm 2mm; vertical-align: top; }
  code { font: 9pt/1.4 ui-monospace, "SF Mono", Menlo, monospace; background: #f1f3f6;
         padding: 0.3mm 1mm; border-radius: 2px; }
  pre { background: #f1f3f6; padding: 2.5mm 3mm; border-radius: 3px; overflow-x: auto;
        break-inside: avoid; }
  pre code { background: none; padding: 0; font-size: 8.5pt; }
  blockquote { margin: 0 0 3mm; padding: 0 0 0 4mm; border-left: 2px solid #c3cad4; color: #3d4552;
               font-size: 9.5pt; }
  a { color: #16191d; }
  hr { border: 0; border-top: 0.4px solid #ccd2da; margin: 5mm 0; }
`;
