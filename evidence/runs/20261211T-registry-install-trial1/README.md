# Installing Rewind from its eve registry into a new project (trial 1)

2026-12-11. A new agent made with `eve init` (it installed **eve 1.11.0**, newer than the 1.7.0
Rewind is developed on), then Rewind's registry, served by the deployment:

```bash
eve registry list --registry https://rewind-sprint-ops.vercel.app/r/registry.json
```

```bash
eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json
```

```bash
eve add @rewind/rewind --non-interactive
```

What happened:

1. `registry list` and `registry view` showed the `rewind` item, its package and its one file.
2. `eve add` created `agent/extensions/rewind.ts`, installed `@demilade/eve-rewind` 0.1.0 from
   `/r/demilade-eve-rewind-0.1.0.tgz` on the deployment (it is not on npm), printed the item's
   setup note, and ended with `{"type":"completed","item":"@rewind/rewind"}`.
3. Following that note, `approval: rewindPolicy()` was added to `agent/agent.ts`. `eve build`
   succeeded.
4. `eve dev` with Claude Sonnet 5.5 and the built-in Linear simulator (`run.ts` here): "Set ENG-3's
   priority to Low" was journalled `verified` and `reversible`; "Undo that." ran `rewind__undo`,
   which reported `undone: 1`, and the reply said ENG-3 was back to Medium.

Found on the way and fixed before this run: the first mount file had example `import` and
`export default` lines in a comment, and eve's mount discovery, which reads the file as text,
refused it ("must default-export a mounted extension"). Also: eve rejects two channel routes that
match the same path, so `/r/registry.json` and `/r/:name` are one route.

One trial. Not in the official eve registry: that needs an issue and maintainer agreement first
(see the docs page).
