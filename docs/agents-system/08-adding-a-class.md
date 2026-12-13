# Adding a business class

C6 of ADR #179. This guide is for whoever adds a new business class, or a new version of an existing class pack. It describes the code as it is today. Every path in backticks exists; `tests/plugin-guide-paths.test.ts` fails if one does not.

The standing rules in [session-rules.md](session-rules.md) apply: test first, fakes only, no model, Bedrock, embedding or paid call in a test. Migrations go through `agents/scripts/migrate.ts` (`npm run db:migrate`), never `drizzle-kit migrate`. For the registry itself, see [07-adding-a-plugin.md](07-adding-a-plugin.md).

## 1. What a class is

A business class says who the project sells to. Today there are three: `b2c` (consumers), `b2b` (businesses) and `b2b2c` (businesses that serve consumers). They are listed in `BUSINESS_CLASSES` in `agents/src/registry/classes/schema.ts`.

A project has exactly one class. It is stored in `app.projects.business_class` (migration `agents/migrations/0041_project_class.sql`). NULL means the founder has not confirmed one yet.

Each class has one typed, versioned pack. A pack is a filter over the one registry. It is never a second registry. It can only narrow what the registry and the global rules already allow. It has no field for terms, run types, risk, hosts or write access, so it cannot widen them.

## 2. What a pack holds

The shape is `ClassPackSchema` in `agents/src/registry/classes/schema.ts`. It is a strict zod object, so an unknown field is refused.

- `id`: the class.
- `version`: a positive integer. Bump it in a reviewed PR whenever the pack changes.
- `traits`: how the business sells, from `TRAITS`. Traits change labels and chips only, never policy. Each trait belongs to one pack.
- `entries.allow`: the registry ids (sources, engines, tools) the class may call. Widget entries are not listed here.
- `widgets.show`: the dashboard widget ids the class shows. Each one becomes the registry entry `widget:<id>`.
- `widgets.chips`: the Studio chips. Each must be a showable widget and must also be in `show`. At most 15.
- `data.peopleData`: off (`{ on: false }`) in every pack. Turning it on needs a lawful basis, an assessment ref and a retention, and brick 11 must be unblocked first.
- `data.evidenceRetentionDays`: optional. At most 30 days, the observability ceiling.
- `caps`: `dayProjectUsd` and `monthProjectUsd`. They may not pass the code defaults.
- `plan`: the objectives the class offers, its `defaultObjective`, and the workflow ids it may run (from `WORKFLOW_IDS`).
- `approvals`: `quoteAboveUsd` (0 today: every quote suspends), and `newSource` and `classChange`, which are always `"founder"`.
- `labels.audienceNoun`: a label id (`customers`, `buyers` or `partners_and_users`). The copy lives in Next. Pack data never enters a prompt as free text.

The v1 packs share most of this. `agents/src/registry/classes/b2c.ts` defines `V1_ENTRIES`, `V1_CHIPS` and `V1_RULES`, and `b2b.ts` and `b2b2c.ts` reuse them. The b2b and b2b2c packs hide `persona-cards` and `citation-reddit`. Those two widgets are consumer views.

## 3. How a run uses the pack

`entriesFor` in `agents/src/registry/classes/index.ts` returns what one run of a class may use. It keeps a registry entry only when all of these hold:

- the pack names it, in `entries.allow` or as `widget:<id>` from `widgets.show`;
- its terms are not `blocked`;
- its own run types and its terms allow the run type;
- its `classes` field is `"all"` or lists the class.

A null class gets nothing. Registry order is kept.

Every run path that picks registry entries asks `createRunClassResolver` in `agents/src/registry/classes/run-class.ts`. It returns the class, the pack ref and the allowed ids. The Listener, for example, drops each adapter outside the set and counts it as `not_in_pack` (`agents/src/listener/collect.ts`).

- A project still in onboarding with no class is refused with `class_unconfirmed`.
- Any other classless project is set to b2c silently (`backfillClass`, logged as a `backfill` event).
- A resumed run passes the pack ref it started under. A ref that does not parse is `bad_pack_ref`. A ref whose version is not the one in code is `pack_stale`, because old pack versions are not kept.

A run records `<class>@<version>` (for example `b2b@1`, from `packRef`) in `app.runs.pack_ref`. Eval results record it too, in `app.eval_results.pack_ref` (migration `agents/migrations/0043_eval_pack_ref.sql`, `agents/src/evals/history.ts`). Rows from before C6 were set to `b2c@1` silently. The eval trend never compares two packs.

## 4. How assertRegistry refuses a mismatch

`assertRegistry` in `agents/src/registry/index.ts` runs at boot, through `loadRegistry`. It checks each entry, then calls `assertClassPacks` in `agents/src/registry/classes/assert.ts` with the shipped packs. A bad pack stops boot. Every message names ids only, never an env value or a description.

`assertClassPacks` refuses a pack when:

- it shows a widget that is not in the mirror (`agents/src/registry/widgets-data.ts`);
- it fails `ClassPackSchema` (the message lists the bad field paths);
- the same class appears twice;
- it turns people data on while brick 11 is blocked;
- a cap is above the code default;
- `defaultObjective` is not one of its `objectives`;
- `quoteAboveUsd` is above the code default;
- a chip is not showable or not in `show`;
- `entries.allow` lists a `widget:` id;
- it names an id the registry does not hold;
- it allows an entry whose terms are `blocked`;
- it names an entry whose `classes` field does not include the class. The message is `registry entry "<id>" is not allowed for class "<class>"`;
- a trait is already owned by another pack.

The `classes` field is the second half of the check. It sits on every registry entry (`RegistryEntrySchema` in `agents/src/registry/schema.ts`) and is `"all"` or a list of classes. Most entries are `"all"`. The two consumer widgets are tagged `["b2c"]` in `agents/src/registry/widgets.ts`. So showing `persona-cards` in a new pack takes two changes in one PR: the pack, and the registry tag. Either one alone is refused.

## 5. Files to touch, in order

Do these on one branch, test first. Steps 1 to 5 are the agents side; 6 to 8 are the database and Next.

1. **The class list.** Add the id to `BUSINESS_CLASSES` in `agents/src/registry/classes/schema.ts`. If it needs a new audience noun, add it to the `labels.audienceNoun` enum there. If it owns a new trait, add it to `TRAITS`.
2. **The pack.** Add a file next to `agents/src/registry/classes/b2b.ts`. Start narrow: copy `V1_ENTRIES` and `V1_RULES`, show only the widgets you have checked, and widen later through a new version. Register it in `CLASS_PACKS` in `agents/src/registry/classes/index.ts`. `packList` follows `BUSINESS_CLASSES`, so the boot assert picks it up.
3. **The pack ref pattern.** `PACK_REF_RE` in `agents/src/registry/classes/index.ts` names the classes. Add the new one.
4. **Registry tags.** Only if the pack shows a widget or entry tagged for some classes only, add the class to that entry's `classes` list (for widgets, in `agents/src/registry/widgets.ts`).
5. **The Guide.** Add the class to `CLASS_CHOICES` in `agents/src/onboarding/schema.ts`, `CLASS_LABEL` in `agents/src/onboarding/chips.ts` and `CLASS_NOUN` in `agents/src/onboarding/fallback.ts`. Decide whether `agents/src/onboarding/class-guess.ts` should propose it, and from which words. The `confirmClass` wording in `agents/src/onboarding/prompts.ts` lists the three classes by name; update it too.
6. **A migration.** The SQL checks name the classes. Add a new numbered file in `agents/migrations/` that widens the checks on `app.projects.business_class`, on `from_class` and `to_class` in `app.project_class_events`, and the `pack_ref` patterns on `app.runs` and `app.eval_results`. Make every statement idempotent. Apply it with `npm run db:migrate`.
7. **Next.** Add the class to `BUSINESS_CLASSES`, `CLASS_LABELS` and `PACK_REF_RE` in `src/lib/studio/classes.ts`, and a new noun to `AUDIENCE_NOUNS` and `AUDIENCE_COPY`. Add it to the onboarding types in `src/components/onboarding/types.ts` and to the `confirm_class` schema in `src/server/agents/onboarding.ts`.
8. **Docs.** Note the new class and its pack version in the ADR and in this guide.

A new version of an existing pack is only step 2: change the pack and bump `version`. Runs that started under the old version and resume later are refused as `pack_stale`.

## 6. Fixtures and tests to add

- **Golden entries.** Add a folder per class under `agents/tests/fixtures/classes/`, like `agents/tests/fixtures/classes/b2b/entries.json`. It lists, for each run type (`dev`, `internal_test`, `customer`), the ids `entriesFor` returns. `agents/tests/registry-classes.test.ts` loops over `BUSINESS_CLASSES` and compares. Write the file by hand, so the test is not a copy of the code.
- **Pack tests.** In `agents/tests/registry-classes.test.ts`, add what the new pack must show or hide, and a refusal test for each new rule. Keep the check that no class is wider than b2c, unless the ADR says otherwise.
- **Replay smoke.** Add the class to `EXPECTED` in `agents/tests/class-replay-smoke.test.ts`. It replays the Listener fixtures (`agents/fixtures/listener/`) under each pack, with no model and no network, and checks the pack ref, the allowed widgets, the plan and the class view.
- **Guide tests.** `agents/tests/onboarding-class-guess.test.ts` for the words that propose the class, and `agents/tests/onboarding-class-turn.test.ts` for the chips and the confirm. The second test also checks that `CLASS_CHOICES` equals `BUSINESS_CLASSES`.
- **Run paths.** `agents/tests/run-class.test.ts`, `agents/tests/listener-class.test.ts`, `agents/tests/visibility-class.test.ts` and `agents/tests/insight-class.test.ts` cover the resolver and each run path. Add a case where the new pack drops an entry.
- **Store and change.** `agents/tests/project-class.test.ts` and `agents/tests/class-change.test.ts` cover `setClass`, the backfill, the events and the inbox change.
- **Migration.** Add a static test for the new SQL, as `agents/tests/eval-history-pg.test.ts` does for 0043: the checks match `PACK_REF_RE`, and every statement is idempotent.
- **Next mirror.** `tests/class-pack-mirror.test.ts` fails when a pack names a widget, chip or audience noun that Next does not know. `tests/studio-classes.test.ts` and `tests/project-class-gateway.test.ts` cover the Studio filter and the gateway.

## 7. How the Guide proposes a class and the founder confirms it

The class is set during onboarding. The model never decides it.

1. **The proposal.** `guessClass` in `agents/src/onboarding/class-guess.ts` reads the Brief's product, one-liner, audience, problem and keywords. It is code only, with no model, and logs nothing. An explicit `b2b2c`, `b2b` or `b2c` wins. Then marketplace words give b2b2c. Then business and consumer words: both give b2b2c, business alone gives b2b, consumer alone gives b2c. Nothing to go on gives null.
2. **The question.** `planTurn` in `agents/src/onboarding/planner.ts` plans a `confirmClass` turn once, when the project has no class and the essentials are done. If onboarding would finish with no class, the finish is held back and replaced by a `confirmClass` with `gate` set. The text is a template from `agents/src/onboarding/fallback.ts`: it names the proposal ("you sell to businesses. Is that right?"), or asks the open question when there is none.
3. **The chips.** `chipsFor` in `agents/src/onboarding/chips.ts` offers one chip per class. `orderClasses` puts the proposal first. The proposal only changes the order.
4. **The confirm.** A chip sends `{ action: "confirm_class", class }`. `TurnInputSchema` accepts only the known classes. In `agents/src/onboarding/turn.ts`, a project with no class gets `setClass`, which writes a `founder_confirmed` event. If the finish was held back, onboarding finishes now.

After onboarding, the Guide no longer sets the class. A change goes through `POST /projects/class` (`agents/src/projects/class-change.ts`). It opens a `brief_change` item in the inbox, at most one live request per project and UTC day. When the founder approves it, `setClass` writes a `founder_changed` event and marks the Brief for a re-run. Data is kept, caps are not reset, and open runs finish under the pack ref they started with. Studio reads the class view from `GET /projects/class` and shows the request in Settings.

## 8. Test commands

```bash
(cd agents && npm run typecheck && npm test)                  # with DATABASE_URL unset
(cd agents && npx vitest run tests/registry-classes.test.ts tests/class-replay-smoke.test.ts)
npx vitest run tests/class-pack-mirror.test.ts tests/plugin-guide-paths.test.ts
```
