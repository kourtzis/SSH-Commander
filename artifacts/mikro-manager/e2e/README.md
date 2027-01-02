# Navigation and runbook browser checks

From the repository root with Node 22 and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/mikro-manager exec playwright install chromium firefox webkit
pnpm --filter @workspace/mikro-manager test:navigation
```

The runner starts its own loopback-only Vite server on port 4183. Leave that port free. On Linux, use `install --with-deps chromium firefox webkit` if browser system libraries are missing.

Each engine runs at phone (390×844), tablet (768×1024) and desktop (1440×900) sizes. Phones test both tapping the menu and opening it with the keyboard. At 768px and above, the sidebar stays open even on a touchscreen, so only the drawer-specific checks are skipped. WebKit covers Safari's browser engine, not the Safari app or a physical iPhone.

To check just the touch-sized WebKit project, append `--project=webkit-phone` to the test command. The corresponding Firefox project is `firefox-phone`; Chromium keeps the original `phone`, `tablet` and `desktop` names.

The tests use isolated admin and operator API fixtures, not real sessions. They exercise the signed-in UI, not backend authorization or SSH connections. GitHub Actions runs both suites on relevant pull requests or through **Navigation browser checks → Run workflow**.

The schedule check saves a job with **Save & Schedule**, edits the schedule that opens, then tries Back, reload, a menu link and signing out. Every choice must survive, a failed save must keep the warning and only the final save may leave. Run it by appending `navigation.spec.ts -g "schedule edits"`.

The menu section check changes sections in one browser, opens a second one on the same account, then signs in as someone else on the first. It also follows a link into a closed section and resets the layout. Run it by appending `navigation.spec.ts -g "menu sections"`.

The sign-in check types through both steps using only the keyboard. The label must stay visible above each field, and nothing may scroll sideways. Run it by appending `navigation.spec.ts -g "sign-in labels"`.

The device template check downloads both blank templates, fills one row in each and compares it through the real file reader. Nothing may be sent while downloading, and a blank template must be refused. Run it by appending `navigation.spec.ts -g "device templates"`.

## Template impact

`template-impact.spec.ts` walks the list by keyboard at each size, pages to the already outdated versions, opens and cancels the separate retirement confirmation, and checks that opening a runbook keeps an unsaved template edit. Any write fails the test. Append `template-impact.spec.ts` to `test:navigation` to run only this check.

## Runbooks and topology

To run just the desktop and phone checks on all three engines:

```sh
pnpm --filter @workspace/mikro-manager test:navigation runbooks.spec.ts --workers=2 \
  --project=desktop --project=phone \
  --project=firefox-desktop --project=firefox-phone \
  --project=webkit-desktop --project=webkit-phone
```

The browser uses the real editor, proposal, change record and approval inbox. Each test starts with fresh in-memory data. A separate reviewer page can approve, but only the requester can confirm release. Recovery must create a new pending request linked to the completed source. The map and list checks follow a proposal into topology, filter a 64-character site, and navigate to a device by keyboard. Only the map itself should scroll horizontally.

The changed-proposal checks first inspect a valid pending or approved request. Reopening it in the same session then returns a simulated HTTP 409. The inbox must remove cached details, explain how to submit a fresh change, and block approval or release. The only allowed decision sent is the reviewer's rejection or the requester's withdrawal. Run just these cases by appending `runbooks.spec.ts -g "a changed proposal"` to `test:navigation`.

The map-limit check starts with 151 simulated devices and verifies the fallback list reaches the final device. Typing `Router` removes one switch and restores the 150-device map without moving focus. Only connections between visible devices should remain in the map and connection list. Run just this check by appending `runbooks.spec.ts -g "151 devices"` to `test:navigation`.

The topology Back checks open a device and return, then confirm the filters, view and focused device are restored and that a new visit starts clean. The refresh checks filter by health, change one connected device in the next simulated inventory and advance the browser clock by 30 seconds. The device and its connections must disappear while the filter, the other connections and keyboard focus stay. Filter with `runbooks.spec.ts -g "topology"`.

The Coverage backup check selects devices by keyboard, cancels the question once, then accepts it. Two devices already have a backup waiting or running, and the list and the question must both say so. Exactly one simulated request may be sent. A second request loses its reply, and **Refresh** must not send it again. Filter with `runbooks.spec.ts -g "backup coverage"`.

The Run Backup check first refuses the queue read, and the window must say that it can't tell. After **Check again**, it must name one chosen device and seven from a group, fit the screen and still send every target once. Filter with `runbooks.spec.ts -g "run backup"`.

The upgrade check starts with two devices chosen on another page. The first start is refused and must keep them. The second is accepted, but its reply is lost after a double click. The page must say that it can't tell, list the run that did start and send nothing more, also after a reload. Filter with `runbooks.spec.ts -g "upgrade start"`.

The operator guide checks sign in as limited and full operators. They reduce, remove and return access while the guide is open, then sign out and let two other people use the same browser. Each must see only their own pages. Filter with `runbooks.spec.ts -g "operator guide"`.

The setup check opens Devices from the menu and from the setup checklist. Only the second visit offers a way back, which must focus the updated checklist or its button when hidden. It also starts a job from there and confirms that unsaved edits still ask before leaving. Filter with `runbooks.spec.ts -g "setup:"`.

The delayed inspection checks hold the response to an already inspected proposal. They verify that both decision buttons wait for revalidation and that an open release confirmation cannot start a change during a focus refresh. They cover both a valid response and a mismatch. Filter with `runbooks.spec.ts -g "during a recheck"`.

The slow decision cases record and apply a simulated approval or release, then hold its reply. They check a burst of clicks, repeated Enter presses, the busy state, the exact request count and the final change record. Filter with `runbooks.spec.ts -g "a slow"`.

Expiry checks use a simulated browser clock. One millisecond before the deadline the action is still available. At the deadline the inbox must block the decision and dismiss an open confirmation, even while the refreshed inbox response is held. Only the simulated server can report the final expired state. Filter with `runbooks.spec.ts -g "expiry blocks"`.

All API requests are intercepted before navigation. The simulated release completes immediately; no application server, database, accounts, device credentials or live routers are needed. To run only the original navigation checks, append `navigation.spec.ts` to `test:navigation`.
