# Research: hosting the app on Vercel in an EU region

Date: 2026-11-25. Question: can this app run on Vercel, pinned to an EU region, without
legal or technical problems, and what would it take?

Every claim links to its source. **Secondhand** marks a claim confirmed only through a
search summary or a secondary site; **unverified** marks a claim no source confirmed.
Prices exclude VAT unless stated.

## Summary

**Vercel can host the Next.js app in Paris (`cdg1`) and is legally defensible today, but
it is the weaker choice for this service.** Functions pin to one EU region, and Vercel
offers both the EU-US Data Privacy Framework and standard contractual clauses for
transfers. Three things count against it. Vercel's DPA places its "primary processing
facilities" in the United States, so logs, request metadata (IP address, user agent,
query string), environment secrets, and support access leave the EU. The CNIL recommends
a provider subject only to EU law for minors' data. And the Privacy Framework is under
open attack: an appeal sits before the Court of Justice, and a June 2026 US Supreme Court
ruling removed the FTC independence the framework cites.

**Risk rating: medium** for Vercel with an EU-owned Postgres; **medium-high** if the
database also goes to a US-owned provider (Neon, Supabase); **low** for an all-EU-owned
stack. For a closed alpha of 30 students the exposure is small, but it grows with every
student, and a fall of the Privacy Framework would force a migration mid-year.

**Vercel also fits the two other services poorly.** The maths checker spawns worker
processes and pins Python 3.11, which Vercel's Python runtime does not offer. Vercel Cron
calls a public route, which the repo's rule on `jobs.ts` forbids. Both would run
elsewhere anyway.

**Recommendation: host the alpha on an EU-owned platform, Clever Cloud first.** It runs
the Node app, the Python checker, Postgres, and a daily cron in Paris, under one French
contract, for about €30 to €50 a month. Before committing, spend a day proving that the
tutor route streams through its proxy. If the association prefers Vercel, use the Pro
plan, an EU-owned Postgres, and the steps in section 8.

## 1. Data residency

**Functions pin to Paris or Frankfurt.** New projects default to Washington, D.C.
(`iad1`); a `regions` key in `vercel.json` or a dashboard setting moves them. Hobby allows
one region, Pro five
([Vercel, function regions](https://vercel.com/docs/functions/configuring-functions/region)).
The region list includes `cdg1` (Paris, AWS `eu-west-3`), `fra1` (Frankfurt), `dub1`,
`arn1`, and `lhr1` ([Vercel, regions](https://vercel.com/docs/regions)).

**Requests are decrypted in the function's region.** Points of presence terminate TCP
and route requests over a private network; "The Vercel region the request is routed to
handles TLS encryption and decryption" ([Vercel, regions](https://vercel.com/docs/regions)).
Routing Middleware deploys to every region regardless of settings (function regions
page); this repo has no `middleware.ts` or `proxy.ts`, so nothing of the app runs at the
edge. Static files sit in the global CDN; they hold no personal data.

**What still leaves the EU:**

| Data | Where it goes | Source |
|---|---|---|
| Runtime logs: request path, search parameters, user agent, region, `console` output | Kept 1 hour (Hobby) or 1 day (Pro); storage region undocumented. The "logs from your browser" filter matches on IP address, so logs hold the client IP | [Vercel, runtime logs](https://vercel.com/docs/logs/runtime) |
| Everything Vercel processes | "Vercel's primary processing facilities are in the United States" (DPA §13.1); data may go anywhere Vercel or its subprocessors operate | [Vercel DPA](https://vercel.com/legal/dpa) |
| Platform data | "Vercel may transfer data to and in the United States and anywhere else in the world" | [Vercel, compliance](https://vercel.com/docs/security/compliance) |
| Platform database and backups | "globally replicated", backed up every two hours, kept 30 days | [Vercel, compliance](https://vercel.com/docs/security/compliance) |
| Builds | Run in `iad1` (**secondhand**: build logs quoted in Vercel community threads; no doc names a build region). Builds touch no student data unless they query the database | none official |
| Environment variables (`DATABASE_URL`, API keys) | Held by Vercel; location undocumented (**unverified**) | none found |
| Support access | Undocumented (**unverified**) | none found |

Two findings in this repo matter here. The sign-in link carries its token in the query
string (`/sign-in/verify?token=`, `src/server/sign-in.ts:54`), and so does the parent
confirmation (`/parent/confirm?token=`, `src/server/profile.ts:161`). Vercel's runtime
logs record search parameters, so live one-time tokens would sit in Vercel's logs for a
day. The app's rule to log errors by name and code keeps student text out of `console`
output.

**Transfers rest on two legs.** Vercel's documentation says it is certified under the
EU-US Data Privacy Framework and that its certification "provides adequate data
protection" ([Vercel, compliance](https://vercel.com/docs/security/compliance)); the same
page also says Vercel relies on the standard contractual clauses. The DPA (effective
31 March 2026) incorporates the 2021 clauses, Module Two for customer data, governed by
Irish law, and does not mention the Privacy Framework. The public DPF list renders by
script and was not checked
([dataprivacyframework.gov](https://www.dataprivacyframework.gov/list)).

**DPA terms worth knowing** ([Vercel DPA](https://vercel.com/legal/dpa)):

- Subprocessors are listed on Vercel's trust portal
  ([security.vercel.com](https://security.vercel.com)), which names AWS, Google,
  Microsoft, Datadog, and Honeycomb but no locations.
- Notice of new subprocessors goes only to customers who email `privacy@vercel.com`; an
  objection must come within five days, and the sole remedy is termination without refund.
- Audit rights are met by the annual SOC 2 Type 2 report.
- Breach notice comes "without undue delay", with no hour count.
- The main terms are governed by California law
  ([Vercel terms](https://vercel.com/legal/terms), updated 19 October 2026).

## 2. Legal risk

**The Privacy Framework stands today.** On 3 September 2025 the General Court dismissed
Philippe Latombe's action against adequacy decision 2023/1795. It held the Data
Protection Review Court independent enough and bulk collection compatible with
*Schrems II*, and noted that the Commission must monitor US law and may "suspend, amend or
repeal" the decision if it changes
([CJEU press release 106/25](https://curia.europa.eu/site/upload/docs/application/pdf/2025-09/cp250106en.pdf)).

**The appeal is pending.** Latombe appealed on 31 October 2025 as case C-703/25 P, on
points of law, with the Commission, Ireland, and the United States as other parties
([InfoCuria, C-703/25 P](https://infocuria.curia.europa.eu/tabs/affair?lang=EN&searchTerm=%22C-703%2F25%22&publishedId=C-703%2F25+P),
**secondhand**: the docket renders by script and was read through search summaries). No
hearing or Advocate General opinion was found as of mid-November 2026 (**secondhand**,
[Captain Compliance](https://captaincompliance.com/education/eu-us-data-privacy-framework-litigation-status-2026/)).
An order of 4 June 2026 appears on the docket; its subject is **unverified**.

**A second threat arrived in June 2026.** On 29 June 2026 the US Supreme Court, in
*Trump v. Slaughter* (No. 25-332), overruled *Humphrey's Executor* and held that the
president may remove FTC commissioners. The EDPB wrote to the Commission on 31 July 2026
that the adequacy decision "explicitly refers to the independence of the US authorities,
including the FTC", and asked it "to closely assess whether this development affects the
functioning" of the decision
([EDPB letter](https://www.edpb.europa.eu/system/files/2026-08/edpb_letter_20260731_us_supremecourt_judgment_trump_v_slaughter_en.pdf)).
noyb asked the Commission to withdraw the decision and announced an annulment action
([noyb, 29 June 2026](https://noyb.eu/en/us-supreme-court-just-blew-eu-us-data-transfers));
no filed case was found (**unverified**). No Commission response was found.

**If the framework falls, Vercel's fallback is weak.** The standard clauses remain, but
the CJEU's *Schrems II* test then requires a transfer impact assessment and supplementary
measures. For a provider that decrypts traffic in its own functions, no technical measure
hides the data from that provider. The CNIL says only client-side encryption with keys
the customer holds keeps data from a cloud provider facing a foreign authority's demand
([CNIL, chiffrement dans le cloud](https://www.cnil.fr/fr/les-pratiques-de-chiffrement-dans-linformatique-en-nuage-cloud-public),
**secondhand**: read through a search summary).

**The CNIL treats minors' data as needing more than adequacy.** In July 2024 it listed
"les données qui concernent des mineurs" among the processing that deserves reinforced
protection and advised "recourir à un prestataire exclusivement soumis au droit européen"
([CNIL, 19 July 2024](https://www.cnil.fr/fr/cloud-les-risques-dune-certification-europeenne-permettant-lacces-des-autorites-etrangeres)).
Its August 2026 page on online tools in schools recommends, because pupils are minors,
protecting their data against disclosure to third-country authorities, and names
SecNumCloud as one way to guarantee a provider subject only to EU law
([CNIL, outils collaboratifs](https://www.cnil.fr/fr/enseignement-premier-second-degres-bonnes-pratiques-outils-collaboratifs)).
Both are recommendations, written for schools and data controllers; they bind no one,
but a regulator reading a complaint about this app would start from them. The same page
says an impact assessment (AIPD) is likely needed for such tools; this app, which
profiles minors' learning and runs an AI tutor, should plan one regardless of host.

**French public doctrine does not bind a private association.**

- *Cloud au centre* (circular 6404/SG of 31 May 2023) requires SecNumCloud for State
  administrations' sensitive data; local authorities are outside it
  ([Légifrance](https://legifrance.gouv.fr/download/file/pdf/cir_45446/CIRC),
  [DINUM FAQ](https://www.numerique.gouv.fr/offre-accompagnement/cloud-administrations/faq/);
  **secondhand**).
- Article 31 of the SREN law (loi 2024-449) and decree 2026-272 of 14 April 2026 apply to
  State administrations, State operators, and six listed GIPs
  ([Banque des Territoires](https://www.banquedesterritoires.fr/secnumcloud-6-gip-assujettis-les-donnees-sensibles-enfin-definies),
  **secondhand**).
- Decree 2025-1165 of 5 December 2025 makes the Ministry's *doctrine technique du
  numérique pour l'éducation* binding on public collèges and lycées, not on providers
  ([Banque des Territoires](https://www.banquedesterritoires.fr/strategie-numerique-pour-leducation-un-decret-definit-un-cadre-de-reference),
  **secondhand**). A Ministry FAQ says the doctrine does not require SecNumCloud
  (**secondhand**). The Ministry's model ENT contract forbids transfers outside the EU
  without the académie's consent
  ([kit juridique](https://www.education.gouv.fr/sites/default/files/2025-07/kit-juridique-441540.pdf),
  **secondhand**).
- In 2022 the Minister told schools not to use the free Office 365 and Google Workspace
  offers, citing the GDPR and *cloud au centre*
  ([AN question 971](https://questions.assemblee-nationale.fr/dyn/16/questions/QANR5L16QE971.pdf),
  **secondhand**).

The doctrine reaches the association indirectly: a lycée or académie that later
recommends, integrates, or contracts with the app will apply its own rules to the
association's hosting. A US-owned host would then be a hurdle.

**Rating.** Medium for Vercel plus an EU-owned database: lawful today, against the
regulator's stated preference for minors, and exposed to a framework that two bodies are
actively contesting. Medium-high with Neon or Supabase, because the database, the most
sensitive store, would also sit with a US company. Low for an all-EU-owned stack, which
needs no transfer mechanism for its core data. This rating is the author's judgment, not
legal advice; the association's lawyer should confirm it in the AIPD.

## 3. Plan terms

**Hobby is for an individual, and its fit for an association is doubtful.** The terms
say: "You shall only use the Services under a Hobby plan for your personal or
non-commercial use" (§4), and define neither word
([Vercel terms](https://vercel.com/legal/terms)). A free nonprofit service is plausibly
non-commercial; a community reply on Vercel's forum, to a French association, quoted the
fair-use guidelines as saying "Asking for Donations does not fall under commercial usage"
([Vercel community, 20 October 2026](https://community.vercel.com/t/hobby-plan-eligibility-non-profit-association-collecting-membership-fees/51027),
**secondhand**: the poster is not identified as staff, and the current guidelines page
renders those examples by script). The larger problem is the contract: a Hobby account
belongs to a person, so the DPA would bind that volunteer, not the association that
controls the data. Hobby also keeps logs one hour, allows one region, offers no team
roles, drains, or spend limits, and gives no email support
([Vercel, Hobby](https://vercel.com/docs/plans/hobby)).

**Pro costs $20 a month per developer seat, with $20 of usage included.** Viewer seats
are free ([Vercel pricing](https://vercel.com/pricing)). What it adds that matters here
([Vercel, Hobby vs Pro](https://vercel.com/docs/plans/hobby)):

- an account the association owns, with roles for several volunteers;
- maximum function duration 800 s (300 s default), against 300 s on Hobby;
- runtime logs kept one day (30 days with Observability Plus);
- spend management, log drains, and email support.

At 30 students the usage should stay inside the included credit: a tutor reply waiting
on the model costs memory time, not CPU time
([Vercel, function limits](https://vercel.com/docs/functions/limitations)). A rough
estimate of 600 replies a day at 30 s and 2 GB gives about 300 GB-hours a month, near
$3 at $0.0106 per GB-hour ([fair-use rates](https://vercel.com/docs/limits/fair-use-guidelines));
the estimate is the author's.

## 4. Technical fit

**The tutor route fits on any plan.** Node functions default to 300 s with Fluid compute,
and the limit includes "time spent ... sending the response, including streamed
responses" ([Vercel, function limits](https://vercel.com/docs/functions/limitations)). A
reply of tens of seconds sits well inside it. Vercel supports streaming from route
handlers, and its Next.js page documents Next.js 16 features such as Cache Components
([Vercel, Next.js](https://vercel.com/docs/frameworks/full-stack/nextjs)).
`src/app/api/tutor/route.ts` returns a `ReadableStream`, which needs no change.

**Any Postgres reachable over TLS works with the `postgres` driver, with two
adjustments.**

- Behind a transaction-mode pooler (PgBouncer, Supavisor), prepared statements fail;
  Postgres.js needs `prepare: false`
  ([Supabase, connecting](https://supabase.com/docs/guides/database/connecting-to-postgres)).
  `runtime.ts` calls `postgres(DATABASE_URL)` with defaults today.
- Fluid compute reuses instances, so the pool on `globalThis` survives between requests.
  Vercel's `attachDatabasePool` helper lists `pg` and others but not Postgres.js
  ([Vercel KB, pooling](https://vercel.com/kb/guide/connection-pooling-with-functions)),
  so set a small `max` and an `idle_timeout` instead, and size them against the
  database's connection limit.

**EU Postgres options:**

| Provider | Owner | EU location | Smallest useful plan | Backups | Source |
|---|---|---|---|---|---|
| Neon | Databricks (US); its pricing page says "from Databricks" | Frankfurt, London (AWS) | Free: 1 GB, scale-to-zero after 5 min. Launch: $0.106/CU-hour, $0.35/GB-month, no minimum | 6 h (Free), 7 days (Launch) | [regions](https://neon.com/docs/introduction/regions), [pricing](https://neon.com/pricing) |
| Supabase | Supabase Inc. (US) | Paris `eu-west-3`, Frankfurt (AWS) | Pro $25/month; Free pauses after a week idle | Daily, 7 days on Pro; PITR $100/month | [pricing](https://supabase.com/pricing), [regions](https://supabase.com/docs/guides/platform/regions) |
| Scaleway | Iliad group (France) | Paris (other EU regions **unverified**) | DB-DEV-S €0.0156/hour (about €11.40/month) plus block storage €0.0993/GB-month | Snapshots €0.03/GB-month | [pricing](https://www.scaleway.com/en/pricing/managed-databases/) (**secondhand**: the page refused automated reading) |
| Clever Cloud | Clever Cloud SAS (France) | Paris | XXS plans €4.64 to €7.70/month (512 MB RAM, 1 to 10 GB, 45 connections); XS Small €19.50 | Daily, 7 kept | [Clever Cloud product API](https://api.clever-cloud.com/v2/products/addonproviders) |
| OVHcloud | OVH Groupe (France) | France (regions **unverified**) | Essential DB1-4 €0.0746/hour (about €54/month) | 48 h retention on Essential | [OVHcloud blog](https://blog.ovhcloud.com/en/posts/pricing-evolution-of-public-cloud-bare-metal-and-vps-at-ovhcloud/) (**secondhand**) |
| Aiven | Aiven Oy (Finland) | Region choice from Hobbyist ($12/month, DigitalOcean, Google, OVH); UpCloud from Startup ($75/month) | Free and $5 plans pick no region | Plan-dependent | [Aiven pricing](https://aiven.io/pricing/postgresql) (**secondhand**) |

**Latency from `cdg1`.** Supabase in `eu-west-3` shares Vercel's AWS region; Neon has no
Paris region, so it pairs with `fra1`. Scaleway, Clever Cloud, and AWS Paris sit in the
same metropolitan area, which should mean one to three milliseconds per round trip
(**unverified**; measure before choosing). The app makes several queries per page, so a
cross-border database (Paris function, Frankfurt database, about 10 ms) would add tens
of milliseconds per page (**unverified**).

Neon and Supabase cancel the point of choosing an EU region: they are US companies on
AWS, so the database would carry the same transfer question as Vercel. With Vercel, pick
Scaleway or Clever Cloud.

## 5. The maths checker

**Vercel's Python runtime can run FastAPI, but not this service as written.**

- It offers Python 3.12, 3.13, and 3.14; the checker pins 3.11
  ([Vercel, Python runtime](https://vercel.com/docs/functions/runtimes/python)). An
  upgrade means re-running its tests.
- Size is no obstacle: the limit is 500 MB uncompressed (same page), and SymPy occupies
  about 80 MB in `maths-checker/.venv` (measured locally).
- `maths_checker/pool.py` spawns worker processes with `multiprocessing` ("spawn"
  context) and talks to them over a `Pipe`, so that a runaway expression can be killed.
  AWS reports that Lambda lacks `/dev/shm`, so `multiprocessing.Pool` and `Queue` fail
  there while `Pipe` works
  ([AWS blog](https://aws.amazon.com/blogs/compute/parallel-processing-in-python-with-aws-lambda/));
  Vercel's limits page says its bundle limits are "enforced by AWS". Whether spawned
  workers survive Vercel's Fluid instances is **unverified**.
- Each cold start would spawn two interpreters that each import SymPy. The app's adapter
  waits 8 s (`src/server/adapters/http-maths-checker.ts`), and the service gives up after
  5 s without a free worker; a slow cold start would show as "unavailable" (**unverified**,
  untimed).

**Run it as a container in the EU instead.** The Dockerfile already builds a non-root
Alpine image.

- *Scaleway Serverless Containers*: billed per use, with a monthly free allowance of
  400,000 GB-s and 200,000 vCPU-s, which a 30-student alpha should not exceed (**secondhand**,
  [Scaleway pricing](https://www.scaleway.com/en/pricing/serverless/)). Scale-to-zero
  brings the cold-start question back; a minimum of one instance avoids it at a cost.
- *Clever Cloud*: a Python or Docker app on a "nano" instance costs about €6.08 a month,
  always on ([Clever Cloud price API](https://api.clever-cloud.com/v4/billing/price-system?zone_id=par),
  hourly price × 730, the author's arithmetic). Two SymPy workers may need the "XS"
  size, about €16.22 (**unverified**).
- *A small VPS* running the image: cheapest, but the association patches it.

**The checker has no authentication today.** The FastAPI app accepts any `POST /check`,
and the adapter sends only a `content-type` header. Public, it would let anyone spend its
CPU, and the expressions it receives are students' answers. Options, from simplest:

1. A shared secret: the adapter sends a header from an environment variable, the service
   refuses requests without it. A small code change in both, with tests.
2. Platform privacy: Scaleway's private containers return 403 without an IAM key in
   `X-Auth-Token` ([Scaleway, secure a container](https://www.scaleway.com/en/docs/serverless-containers/how-to/secure-a-container/),
   **secondhand**). The adapter would send that header.
3. An IP allowlist: Vercel's fixed egress IPs cost $100 a month per project and are
   shared with other customers ([Vercel, Static IPs](https://vercel.com/docs/networking/static-ips)).
   Too dear for the alpha, and still needs a secret.

On an all-EU platform the checker can sit beside the app, which simplifies all three.

## 6. The daily retention job

**Vercel Cron conflicts with the repo's rule.** It triggers a job by "an HTTP GET
request to your project's production deployment URL", protected at best by a
`CRON_SECRET` bearer header, and runs only once a day at an unpredictable minute on Hobby
([Vercel, cron jobs](https://vercel.com/docs/cron-jobs),
[managing cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)). That needs a
public route importing `src/server/jobs.ts`, which `CLAUDE.md` forbids.

**Vercel Schedules (beta) can call a "private Vercel Function that has no public URL"**
([Vercel, schedules](https://vercel.com/docs/schedules)). That meets the rule's intent,
but it is beta, its wording still needs a `CLAUDE.md` change, and whether a standalone
function deploys beside a Next.js app is **unverified**.

**Compliant alternatives, each running `node scripts/retention.ts` as today:**

| Option | How | Caveats | Source |
|---|---|---|---|
| Scaleway Serverless Jobs | A cron-scheduled job runs a container image; time zone selectable; runs kept 60 days | Needs an image of the Node app | [Scaleway, create a job](https://www.scaleway.com/en/docs/serverless-jobs/how-to/create-job/) (**secondhand**) |
| Clever Cloud `cron.json` | Crontab lines in the repo run on the app instance; `CRON_TZ=Europe/Paris` supported | Every instance runs every job, so check `INSTANCE_NUMBER`; missed runs are not replayed; Docker apps do not run it | [Clever Cloud, cron](https://www.clever.cloud/developers/doc/manage/cron/) |
| systemd timer on a VPS | Standard Linux scheduler | The association maintains the server | none needed |
| GitHub Actions | Scheduled workflow | GitHub-hosted runners' location is undocumented for standard plans; EU data residency exists only on GitHub Enterprise Cloud on GHE.com. The runner would hold `DATABASE_URL` and send students' warning emails: avoid | [GitHub, data residency](https://docs.github.com/en/enterprise-cloud@latest/admin/data-residency/about-github-enterprise-cloud-with-data-residency) (**secondhand**) |

The job already tolerates missed and duplicate runs: failed warnings and deletions are
retried at the next run (`scripts/retention.ts`). Whatever runs it needs a production
email transport, which `src/server/runtime.ts` still lacks.

## 7. Comparison

| | Vercel + EU-owned Postgres | All EU-owned (Clever Cloud or Scaleway) |
|---|---|---|
| Legal risk | Medium: US owner, logs and metadata in the US, rests on a contested framework, against the CNIL's advice for minors | Low: no transfer for core data; check each provider's own subprocessors |
| Ops effort | Lowest for the app (git push, previews); three vendors in all, since the checker and job run elsewhere | Clever Cloud: one vendor, git-push PaaS for Node, Python, Postgres, and cron. Scaleway: more assembly (registry, containers, IAM) |
| Monthly cost at 30 students | About €30 to €40: Pro $20 + Scaleway DB about €12 + checker and job near the free tier (estimate) | Clever Cloud about €29 to €52: Node XS €16.22, Python nano €6.08 or XS €16.22, Postgres €6.50 to €19.50 ([price API](https://api.clever-cloud.com/v4/billing/price-system?zone_id=par)); Scaleway likely lower (**unverified**) |
| Maths checker | Elsewhere; needs a secret header | Beside the app; still add the secret header |
| Retention job | Elsewhere, or Schedules (beta) with a rule change | Native: `cron.json` or Serverless Jobs |
| Tutor streaming | Documented | **Unverified** on Clever Cloud's proxy and Scaleway's containers: test first |

## 8. What Vercel would take

If the association chooses Vercel despite the above:

1. Create a Pro team owned by the association, not a volunteer's Hobby account. Email
   `privacy@vercel.com` to receive subprocessor notices.
2. Set `"regions": ["cdg1"]` in `vercel.json`. Leave Web Analytics and Speed Insights
   off; the spec forbids trackers.
3. Put Postgres with Scaleway or Clever Cloud in Paris. Set the pool's `max` and
   `idle_timeout`; add `prepare: false` if a transaction pooler sits in front.
4. Move the one-time tokens out of query strings, or accept that Vercel logs them for a
   day.
5. Run the checker as a container in the EU with a shared-secret header.
6. Run the retention job off Vercel.
7. Name Vercel, its transfer basis, and US processing in `/confidentialite` and
   `parentNotice`, which await legal review anyway. Record the transfer impact assessment
   in the AIPD.
8. Plan an exit: the app uses no Vercel-only API, so a move needs only a Node host. Keep
   it that way.

## Open questions

- Does the association's lawyer accept a US-owned host for minors' data, given the CNIL's
  2024 advice? The answer decides the whole question.
- Does Clever Cloud's proxy pass the tutor's NDJSON stream piece by piece, and what is
  its request timeout? A one-day deployment test answers both.
- How long do Scaleway and Clever Cloud keep platform logs, and where do their own
  subprocessors sit?
- Will any lycée or académie partner with the alpha? Its contract terms would then bind
  the hosting.
- Has noyb filed its annulment action, and has the Commission answered the EDPB? Check
  again before the alpha opens on 18 January 2027.
