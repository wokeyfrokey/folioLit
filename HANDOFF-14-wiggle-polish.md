# HANDOFF — folioLit #14 Wiggle & Micro-Vibration Polish (branch `feat-socket-wiggle-polish`)

Repo: `C:\Users\Wax\Desktop\4 PROJECTS\ScriptAtlas\folioLit` · Windows PowerShell · do **NOT** run `npm install`.

## Git state (right now)
- On branch `feat-socket-wiggle-polish` @ `0bfc432` (= `main` = `origin/main`, so a `--ff-only` merge will be possible).
- **Nothing committed yet** — all work is in the working tree:
  - `M src/studio/ui/motion-tokens.ts` (+37)
  - `M src/studio/whiteboard/TactileSocketHandle.tsx` (+80/-)
  - `M src/studio/whiteboard/WhiteboardActionsContext.tsx` (+17)
  - `M src/studio/whiteboard/WhiteboardCanvas.tsx` (+81/-)
  - `?? tests/e2e/socket-wiggle-polish.spec.ts` (new, ~330 lines)
  - `M tests/e2e/tactile-socket-hitboxes.spec.ts` (waitSettled hardening, see below)
- Delete `HANDOFF-14-wiggle-polish.md` before committing (never `git add` it).

## What was implemented (audit of #14 gaps, all landed)
Existing since hitboxes commit `07b4e6e`: eager hover wiggle, scale-to-1.5 + accent ring, magnetic beacon (CSS loop), origin 1.55x lock, dimming, `mss-arrival-ring`, full CSS reduced-motion neutralization in `src/index.css`. **Gaps filled:**

1. **Token centralization** (`motion-tokens.ts`): `SOCKET_WIGGLE_KEYFRAMES {x:[0,-1.5,1.5,-1,1,0], rotate:[0,-8,8,-5,5,0]}` + `SOCKET_WIGGLE_TRANSITION` (0.34s easeInOut); NEW `SOCKET_REJECT_SHAKE_KEYFRAMES {x:[0,-3,3,-2,2,0]}` / `SOCKET_REJECT_TRANSITION` (0.28s); NEW `SOCKET_SNAP_PULSE_KEYFRAMES {scale:[1.2,1.65,1.45]}` / `SOCKET_SNAP_TRANSITION` (0.5s EASE_BEZIER). The hover branch of `TactileSocketHandle` now consumes these instead of inline literals.
2. **Rejection shake**: `SocketCue {kind:"reject"|"snap"; nodeId; handleId; nonce}` in `WhiteboardActionsContext.tsx` (field `socketCue: SocketCue | null`). In `WhiteboardCanvas.tsx`: `flashSocketCue(kind,nodeId,handleId)` (monotonic nonce ref, auto-clears via 620ms timer ref, unmount cleanup). `handleConnectEnd`: if released with `connectionState.toNode` set but not valid (self-loop, source→source, ephemeral pair, end-terminal), flash `reject` — handle id from `connectionState.toHandle?.id`, falling back to `event.target.closest(".react-flow__handle")`'s `data-handleid`.
3. **Snap flourish**: `flashSocketCue("snap", target, targetHandle)` in `handleSocketConnect` (both staged-promotion branch and normal rewire branch) and in `handleSocketReconnect` (unconditional, before the `moved` split). Wire-drop Quick-Create: `quickCreateOriginRef` remembers `{nodeId,handleId}` at drag-end over empty canvas; on `quickInsertAtTarget`'s createdUid callback, snap-pulses the **origin** socket. Provider `useMemo` value+deps carry `socketCue`.
4. **`TactileSocketHandle.tsx`**: local `activeCue` state — effect matches incoming `socketCue` by `nodeId` + `(handleId ?? null)`, de-dupes by `nonce` ref, auto-clears after 640ms. Animate state-machine priority: **reject** (shake keyframes + red `REJECT_HALO`; under `useReducedMotion()` → static scale 1.15 + red halo, no x-oscillation) → **snap** (scale pulse + `targetSnapHalo`; pure scale, reduce-safe) → existing origin / target-beacon / target-hover / dimmed / hover / rest. New DOM hook: `data-socket-cue={activeCue?.kind ?? ""}` on the Handle.
5. **New E2E `tests/e2e/socket-wiggle-polish.spec.ts`** (parameterized `no-preference`/`reduce`, viewport 1440×900): WIG-01 hover (scale>1.25 both modes; txSpread>1px only no-preference, <0.6 reduce; hub card transform unchanged). WIG-02 reject (drag option-0→option-1 same hub; cue recorded `reject|<hubNodeId>|option-1`; edge count unchanged; `/1 edited/` hidden; shake spread>2 or reduce-static). WIG-03 snap (drag option-2 to empty pane → `mss-quick-create-menu` → click first `[data-testid^="mss-quick-create-option-"]` → cue `snap|<hubNodeId>|option-2` on origin, maxScale>1.15, `/1 edited/` visible, cue clears to `""`). All end with `overlappingPairs()===0` + zero console/page errors. Helpers copied: `enterSandbox`, `trackErrors`, `overlappingPairs`, `findEmptyPanePoint` (from movable-nodes spec), plus `sampleDot` (DOMMatrix sampling) and `startCueRecorder`/`recordedCues` (**MutationObserver on `data-socket-cue`**).
6. **Regression fix in `tactile-socket-hitboxes.spec.ts`**: added `waitSettled(page)` (polls first node boundingBox for <0.5px stability, 5s timeout), called after the TOC courtyard teleport and after `stayQuiet.scrollIntoViewIfNeeded()`. Root cause of newly-red TSH-01 (confirmed via probe, reproducible on BOTH baseline and branch = environment, NOT my src diff): on a loaded machine the teleport's pan/zoom glide (ends ~85% zoom) outlasts the fixed 600ms wait → handle boxes stale → mousedown never opens a connection → `.react-flow__connection` absent at their assertion.

## Gates — status
| Gate | Status |
|---|---|
| `npx tsc --noEmit` | ✓ 0 (after debug removal) |
| `npm run build` | ✓ 0 |
| `npx vitest run` | ✓ 272/272 |
| hexagon: `rg -l "@xyflow/react\|elkjs" src --glob "!src/studio/whiteboard/**"` | ✓ 0 files |
| debug residue (`CUE-DEBUG`, `console.debug` in src) | ✓ none; `zz-probe.spec.ts` deleted |
| `socket-wiggle-polish.spec.ts` standalone | ✓ 6/6 (before frameHub settle edit — **re-run needed**) |
| **TSH + wiggle specs after settle fix** | ✗ **UNVERIFIED — this run was interrupted** |
| **Full Playwright suite (~107 tests)** | ✗ last full run: 104/107 (3 fails = the flake the settle fix addresses) — **must re-run** |

## Next steps (exact)
```powershell
cd "C:\Users\Wax\Desktop\4 PROJECTS\ScriptAtlas\folioLit"
npx tsc --noEmit                                   # must be 0
$env:CI="1"
npx playwright test tests/e2e/tactile-socket-hitboxes.spec.ts tests/e2e/socket-wiggle-polish.spec.ts --reporter=list
# then full:
npx playwright test --workers=2 --reporter=list    # ALL ~107 must pass; ~4-6 min
```
If port 4173 is held by a zombie node process: `Get-NetTCPConnection -LocalPort 4173 -State Listen` → kill PID.

Then:
```powershell
Remove-Item HANDOFF-14-wiggle-polish.md
git add src/studio/ui/motion-tokens.ts src/studio/whiteboard/TactileSocketHandle.tsx src/studio/whiteboard/WhiteboardActionsContext.tsx src/studio/whiteboard/WhiteboardCanvas.tsx tests/e2e/socket-wiggle-polish.spec.ts tests/e2e/tactile-socket-hitboxes.spec.ts
git commit -m "feat(ui): complete socket hover micro-vibration wiggle and wire-snap feedback"
git push -u origin feat-socket-wiggle-polish
git checkout main; git merge --ff-only feat-socket-wiggle-polish; git push origin main
```

## Gotchas for the cloud agent
- PowerShell: `$env:CI="1"` (never inline `CI=1 cmd`); nested quotes break `rg` — prefer the grep tool.
- Playwright webServer spawns its own `npm run dev` on 127.0.0.1:4173 (`reuseExistingServer:false` under CI).
- Cues live ~620ms — **post-hoc attribute polling loses them**; record with the MutationObserver BEFORE the interaction (already the spec's pattern).
- `data-socket-state="target-hover"` is DOM-mouseenter based and unreliable mid-drag; `target-beacon` (context-driven) is reliable. Never gate a drop on target-hover (that gate caused a regression attempt — reverted).
- The old spec's `hub.getByText("⇒ stay_quiet")` success proof is **vacuous**: option rows always render `⇒ {jumpTarget}` (`ChoiceHubNode.tsx` line 75; default story has "Stay quiet. => stay_quiet"). Use edit badge + recorded cues instead.
- Handle→section-socket drops in the sandbox do NOT open a connection (release over the section header lands as empty-canvas → Quick-Create menu). Reliable snap-cue path = wire-drop Quick-Create (WIG-03's design).
- Motion components set inline transforms — Tailwind translate classes get clobbered; `prefers-reduced-motion` must suppress oscillating x/rotate but keep static scale/ring states (implemented via `useReducedMotion()` branches).
- If a test fails with "connection line never appears": suspect stale coordinates from un-settled pan — do NOT revert the waitSettled additions.
- After merge: save to Engram — the SocketCue contract (nonce, 620ms clear, reject/snap firing sites), the vacuous-⇒-label + cue-window + settle-pan e2e lessons, and that TSH-01 flakiness was environment (fixed with waitSettled, branch `tactile-socket-hitboxes.spec.ts`).
