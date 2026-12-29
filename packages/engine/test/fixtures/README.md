# Test fixtures

Sample invoices, used to test the readers. The published ones are unchanged, except that the attachments inside
`xrechnung/en16931-2026_comprehensive_ubl.xml` were emptied to keep the file small.

| Folder | Source | Licence |
| --- | --- | --- |
| `xrechnung` | [itplr-kosit/xrechnung-testsuite](https://github.com/itplr-kosit/xrechnung-testsuite), the official suite of the German standard | Apache 2.0, see `xrechnung/LICENSE` |
| `hybrid`, `fatturapa` | [ZUGFeRD/corpus](https://github.com/ZUGFeRD/corpus) | Apache 2.0, see `LICENSE` in each folder |
| `own` | Written for these tests in the form that Peppol asks for. The companies are made up | Part of this project |

`npm run corpus` downloads the complete suites and reads every file in them. They are too large to keep
here, and the Peppol examples have no licence that allows passing them on.
