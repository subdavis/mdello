# Herdr Desktop mods

mdello's additions to [Herdr Desktop](https://herdr.dev): the `my-agents` mod (agents list with
each agent's mdello cards) and the `my-main` layout that uses it.

Edit here, never in `~/.config/herdr-app`. Herdr only hot-reloads real files in its home
(not symlinks), so `sync.mjs` copies `mods/` and `layouts/` there. Copied `.js` files get a
2-line "GENERATED, do not edit" header, so Herdr's error line numbers are 2 more than here.

```sh
yarn herdr:sync    # copy once
yarn herdr:watch   # copy on every save; Herdr reloads the open mod
herdr-app check ~/.config/herdr-app/mods/my-agents
```

Sync won't overwrite a file that changed in Herdr's home since the last sync (an agent following
Herdr's AGENTS.md edits there). It reports `CONFLICT`. Copy the change back here, or use
`--force` to discard it. Files deleted here aren't deleted there.

## Herdr updates

Herdr never updates the clones. `upstream/` holds the shipped files they were cloned from (version in
`upstream/VERSION`). After a Herdr update:

```sh
H=~/.config/herdr-app
VER=$(herdr-app --version | cut -d' ' -f2)
# 1. Merge upstream changes into the mod (conflicts get markers)
git merge-file mods/my-agents/agents.js upstream/sheet-side/agents.js $H/mods/sheet-side/agents.js
# 2. Rebuild the layout: shipped main with the agents block pointed at my-agents
jq --arg v "$VER" '(.. | objects | select(.id? == "agents" and .content?.mod == "sheet-side") | .content) = {mod: "my-agents"}
    | .cloned_from = {name: "main", version: $v}' $H/layouts/main.json > layouts/my-main.json
# 3. Refresh the base snapshot
cp $H/mods/sheet-side/{agents.js,main.js,sidebar.js,mod.json} upstream/sheet-side/ && cp $H/layouts/main.json upstream/
printf '%s\n' "$VER" > upstream/VERSION
yarn herdr:sync && herdr-app check $H/mods/my-agents
```

`main.js` is a thin agents-only wrapper derived from `sheet-side/main.js` and `sheet-side/sidebar.js`;
diff those against `upstream/sheet-side/` if the sidebar shell changes. The sort popup delegates
directly to the shipped `agents` mod.
