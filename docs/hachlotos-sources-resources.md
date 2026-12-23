# Hachlotos / Sources and Resources

## Public pages
The public content library has exactly two pages:
- /hachlotos.html — combined Hachlotos and Sources page. Hachlotos display linked source references, and all published sources are browsable in a separate section on the same page.
- /resources.html — separate Resources page with resource headings/collections and individual resources.

The homepage links to these two pages only. The source API remains GET /api/sources; it does not create a third public page.

## Relationships
A Hachlota can be published with no source and no resource. Sources are optional many-to-many relationships. A Hachlota can link to individual resources, one or more resource headings, or both. Resource links navigate directly to the matching item or heading on the Resources page.

## Suggestions and requests
Both public pages have a submission form. The combined Hachlotos / Sources page accepts Hachlota suggestions, source suggestions, and corrections. The Resources page accepts resource suggestions, new heading suggestions, and corrections. A title and description are required; link and contact email are optional. Submissions are stored in D1 with their originating page and timestamp, and never publish automatically.

The private admin portal has a Suggestions & Requests section. Administrators can edit a submission, reject it, or approve it by converting it into an unpublished draft Hachlota, source, resource, or resource heading. The draft is then edited and explicitly published from Content library.

## Admin content management
The private admin portal supports create, edit, and delete for Hachlotos, sources, resource headings, and resources. Source verification state and private notes are maintained; private notes are never returned by the public Sources API. Hachlotos without source citations remain valid.

## Database
Migration 0029_hachlotos_sources_resources.sql creates the content tables. Migration 0030_content_suggestions.sql stores visitor proposals and their review/conversion state. Apply migrations only together with the Worker code that uses them.
