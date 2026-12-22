<!--
  ИСТОРИИ ИЗ ОПЫТА — блок «From my experience» под ответом на карточке.

  Формат:
    ## <id вопроса>          ← id из data/questions.json (например, js-closure)
    текст в markdown         ← **жирный**, `код`, списки
    Пустой раздел или удалённый раздел = блок не показывается.

  Комментарии вроде этого в приложении не видны — пометки для тебя:
    без пометки             — основа из резюме (цифры и факты оттуда), детали додуманы
    «основа: код рабочих проектов» — по коду проектов, привязка к проекту додумана
    «гипотетически»         — «как бы я сделал» на реальном проекте; в проде этого не было, так и говорить
    «выдумано»              — фантазия, перепиши на свой реальный опыт

  Найти id вопроса: Каталог → открыть вопрос → в адресе #/q/<id>, или поиск по questions.json.
-->

## js-async-await
On the resource planner, the dashboard loaded data as a chain: `await` the user, then `await` the projects, then `await` the assignments. Each call waited for the previous one, even though only the last one actually needed data from the first. I grouped the independent requests into `Promise.all`, so three round trips became one, and the first screen got noticeably faster. Later this moved into TanStack Query, where parallel queries come for free and dependent ones use `enabled`.

**Takeaway:** `await` in a row is sequential by default, so always ask whether the second request really depends on the first.

## js-deep-copy
A real bug from the planner: the "duplicate assignment" feature used spread, `{ ...assignment }`, and the copy shared the nested `periods` array with the original. Editing hours in the copy silently changed the original row in the table until the next refetch. The fix was `structuredClone`, and after that we agreed on a rule: anything that goes into a form as default values gets cloned, and store updates are always immutable.

**Takeaway:** spread is a shallow copy. For nested data use `structuredClone` or immutable updates.

## js-event-loop
On the ERP project, the financial analytics page aggregated a few thousand documents on the client before passing them to the charts. It was one synchronous loop, so the tab froze for about a second and clicks just queued up: a classic long task blocking the event loop. I split the aggregation into chunks and yielded back to the browser between them with `setTimeout` (today I'd use `scheduler.yield()`). The Excel export I'd move to a Web Worker. The page stayed responsive while the numbers were calculated.

## js-closure
A stale closure bug in the learning modules on the healthcare portal. Autosave ran in a `setInterval` created inside `useEffect` with an empty dependency array, so the callback closed over the state from the first render and kept saving the *initial* answers. QA caught it because progress "reset" after a reload. I fixed it by keeping the latest answers in a `useRef` that the interval reads, and later replaced the interval with a debounced save on change.

**Takeaway:** every render creates a new closure, and timers and listeners keep the one from the render that created them.

## js-browser-storage
In the healthcare portal's learning modules, doctors could spend 20–30 minutes on one course, and losing progress on reload was the top complaint. I added autosave: answers went to `localStorage` right away (debounced) as a fast local draft, and to the server through the NestJS API every few steps, so progress followed the user across devices. On load we compared timestamps and took the newest. Auth tokens never went to localStorage; they lived in httpOnly cookies.

And for my own interview trainer I used IndexedDB: it's async, stores structured data, and handles a log of thousands of answers without blocking the main thread.

## js-error-handling
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On a public financial-literacy project, the SPA loaded server settings with one request at startup. If that request failed, the whole app showed a blank screen. I made it resilient: a 10-second timeout, then a fallback to typed `DEFAULT_SETTINGS`, and every field is normalized, so a missing or wrong-type value is replaced with the default and components never check for `undefined`. On top of that, an axios interceptor maps HTTP errors to user-friendly toasts, and error boundaries wrap independent widgets.

**Takeaway:** decide for each failure what the user should see. A blank screen is never the right default.

## js-polyfills
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On a government educational portal we had a real requirement to support old browsers: some users were on outdated school and office machines. The project was on Create React App with explicit polyfills: `whatwg-fetch`, `Element.closest`, smooth `scroll-behavior`, `classList` on SVG. I learned to check browserslist and analytics first and polyfill only what's actually used. Otherwise you ship extra kilobytes to everyone for a few percent of users.

## code-promise-pool
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would use a pool on the hockey platform, in the document check module: a team representative uploads a batch of scans, 20–30 files of 2–5 MB. If everything goes through `Promise.all`, the server gets a spike of 30 heavy requests at once, some of them time out, and one error fails the whole `Promise.all`, so the user can't tell which files made it. I would make a pool of 3 parallel uploads with `allSettled` semantics: each file has its own progress and status, and the "retry" button restarts only the failed ones. For 25 files of 3 MB that's about 75 MB, and with three uploads at a time it would take a calm minute or minute and a half, without a frozen page or 504 errors.

## html-script-async-defer
On the healthcare portal, marketing kept adding third-party scripts: analytics, a cookie consent banner, a video player SDK. Some were plain blocking `<script>` tags in the head, and LCP suffered. I audited them: analytics moved to `next/script` with `afterInteractive`, non-critical widgets to `lazyOnload`, and the consent banner stayed early because it's legally required before any tracking. That alone gave a visible win in Lighthouse without touching our own code.

## br-event-delegation
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would use delegation in the old tournament summary table on the hockey platform: before the rewrite to TanStack Table it would have 300–500 rows with 10–15 clickable cells each, so up to 5–7 thousand handlers. I would put one handler on `tbody`, find the cell with `event.target.closest('td[data-match-id]')` and take the match ID from the data attribute. There's still one handler, and rows added by pagination work right away. In React this is needed mostly for non-React widgets and third-party tables, because React already delegates events to the app root.

## perf-memory-leaks
QA on the healthcare portal noticed the learning modules got slower after several lessons without a reload. In the DevTools Memory tab I took heap snapshots before and after navigating between lessons and saw detached DOM nodes and a growing number of carousel instances. The carousel and a `resize` listener were never destroyed on unmount. Proper cleanup in the `useEffect` return (`swiper.destroy()`, `removeEventListener`, aborting pending fetches) flattened the memory graph.

**Takeaway:** every subscription needs an owner who unsubscribes.

## css-specificity
While our frontend still lived inside the Drupal theme, our components fought with CMS styles: Drupal had selectors like `#main .region .block a`, and people answered with `!important`. I moved our components to CSS Modules with flat, single-class selectors and wrapped the legacy theme in a cascade layer, `@layer legacy`, so our unlayered styles win regardless of specificity. The number of `!important`s dropped from a few dozen to almost zero.

## css-bem
On the hockey platform the styles were global SCSS with BEM, like `tournament-card__title--active`. BEM worked while the team was small, but we still got collisions when two developers picked the same block name. During the migration to Next.js we switched to CSS Modules: class names became local, and BEM-style naming stayed only as a convention inside a module. I'd still pick BEM for a plain HTML or CMS site without a build step.

## css-preprocessors
My best example is theming on the healthcare portal. The business wanted to change the site palette without a release. I built it on SCSS maps: palettes and component variants are described as maps, and an `@each` loop generates CSS Custom Properties from them. The admin panel stores the palette, the server injects it as CSS variables, and components only read `var(--color-primary)`. A new button variant became one entry in the config instead of a new stylesheet.

## css-mixins
In the same theming system on the healthcare portal, a mixin generated a full component variant from config: `@include button-variant($bg, $text, $hover)` produced the base, hover, `:focus-visible` and disabled states. Before that, each new variant was 40 lines of copy-paste, and someone always forgot the focus style. With the mixin, a variant is one line and the accessibility states come for free.

## css-z-index
A classic bug from the healthcare portal: a modal appeared *under* the sticky header even though it had `z-index: 9999`. The reason was a stacking context: the modal was rendered inside a container with `transform`, so its z-index only competed inside that container. I moved modals to a portal at the end of `body` and introduced a small z-index scale in SCSS variables (`dropdown`, `sticky`, `modal`, `toast`) instead of random big numbers.

## css-position
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
This is how I would build the standings table on the hockey platform: it has 20+ columns (games, wins, losses, goals, points, penalties), and a 375 px phone shows three of them. I would give the header `position: sticky; top: 0`, the team name column `sticky; left: 0`, both an explicit background and a `z-index` so rows don't show through, and the corner cell an even higher `z-index`. The main trap: sticky works only inside the nearest scroll container, so `overflow: hidden` on any parent in between breaks it, and the scroll should be on the table's own wrapper with `overflow-x: auto`.

## css-vh-vw
The interactive learning modules on the healthcare portal had a full-screen layout with `height: 100vh` and the "Next" button pinned to the bottom. On iPhone the button hid behind Safari's toolbar, because `100vh` is the largest viewport, with the toolbar collapsed. I switched to `100dvh` with a `100vh` fallback and added `env(safe-area-inset-bottom)` for the home indicator.

## css-heavy-properties
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On pharma landing pages we had cards that animated `box-shadow` and `top` on hover, and on mid-range Android phones the animation stuttered. The Performance panel showed layout and paint on every frame. I rewrote it to animate only `transform` and `opacity`: the shadow sits on a pseudo-element and only its opacity changes. That runs on the compositor, and the animation became smooth.

## css-fluid-layout
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
For landing pages I use fluid typography and spacing with `clamp()`, for example `font-size: clamp(1.5rem, 1rem + 2vw, 2.5rem)`, instead of five media queries for every heading. On one project this cut the number of breakpoint overrides roughly in half, and the layout looked right on in-between sizes the designers never drew, like tablets in landscape.

## html-semantics
Two cases where it really mattered. On the hockey platform, after moving to SSR, we fixed the markup: one `h1` per page, `main`, `nav`, a real `table` for standings. It helped SEO. On the healthcare portal, while building the accessible version, I saw that screen reader users navigate by landmarks and headings, and a `div` with an `onClick` was invisible to them until we replaced it with a `button`.

## css-custom-checkbox
In the accessible version of the healthcare portal, custom checkboxes in quizzes were `div`s with background images: not focusable and not announced by screen readers. I rebuilt them the right way: a real `input type="checkbox"`, visually hidden but still in the accessibility tree, a styled `span` next to it via `input + span`, and `:focus-visible` styles. Keyboard and screen reader support came for free.

## react-state-manager
On the resource planner everything lived in global stores, including server data, so screens fell out of sync and requests were duplicated. I split state by type: server state went to TanStack Query (caching, deduplication, invalidation after mutations), shared UI state like the selected period and filters went to a small Zustand store, and form state went to React Hook Form. The stores shrank to a few small slices. On the earlier ERP project we used Redux Toolkit with RTK Query, which is the same idea inside Redux.

## react-local-vs-global
My rule after refactoring the planner: start with local state, lift it only when two distant components need it, and never copy server data into a global store. In the planner a modal's open flag lived in the global store "just in case", and toggling it re-rendered half the app. Moving it back into the component fixed that. What stays global: the current user, the selected period that several pages share, and the theme.

## redux-toolkit
On the ERP project, API calls were hand-written thunks: each one dispatched pending, fulfilled and rejected manually and stored data in slices. Lots of boilerplate and no caching. I migrated them to RTK Query: endpoints became declarative, and we got caching, request deduplication and tag-based invalidation after mutations. Page load dropped by about a second, mostly because we stopped refetching the same reference data on every page.

## react-useeffect
The planner had "effect chains": one `useEffect` fetches data and sets state, another watches that state and fetches something else. That caused races: changing filters quickly could show results from an older request. I moved data fetching to TanStack Query, where the key includes the filters and outdated requests are cancelled, and removed effects that only derived state; those became plain calculations during render. About half of the `useEffect`s in the project went away.

## react-usememo
A practical case from the planner: the TanStack Table column definitions were re-created on every render, so typing in the search box re-rendered every cell. Wrapping `columns` and the processed `data` in `useMemo` fixed it. But I don't memoize by default, only when a value is expensive to compute or goes into a memoized child or a dependency array.

## react-memo
In the planner table I wrapped row components in `React.memo`, but it only helped after I made the props stable. Before that, an inline `onEdit={() => …}` broke memoization on every render. That's my usual point: `React.memo` without stable props does nothing, so I check with the Profiler first.

## perf-rendering-react
In the planner, typing in the filter input made the whole summary table lag. I opened the React DevTools Profiler with "highlight updates" and saw every keystroke re-render all 500+ rows: the filter state lived in the parent, columns were re-created each render, and row callbacks were new functions. I moved the input state down, memoized columns and data, wrapped rows in `React.memo` and deferred the filter value with `useDeferredValue`. Typing became instant.

## react-usecontext
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On the financial-literacy project we used context for app-wide values that rarely change: server settings loaded at startup, the theme, and an "impaired vision mode" flag that switched the whole UI to large fonts and high contrast. I deliberately kept frequently changing data out of context, because every consumer re-renders when the value changes. For that we had a store.

## react-controlled
The planner's assignment form had about 40 fields, including dynamic rows of periods. It was fully controlled with `useState`, and every keystroke re-rendered the whole form. I moved it to React Hook Form, which is uncontrolled under the hood: inputs keep their own value and the form reads it through refs, with Zod schemas for validation. The typing lag disappeared, and the form code shrank by about a third.

## react-keys
A bug from the drag-and-drop questions in the learning modules: the list of answer options used the array index as `key`. After the user reordered items, the text in the inputs stayed in place while the items moved, because React matched elements by position. Switching to stable ids from the data fixed it.

## react-error-boundary
On the healthcare portal one page could include several independent interactive modules from the CMS. One broken module, say with bad CMS data, unmounted the whole page. I wrapped each module in an error boundary with a small fallback ("This block couldn't load") and error reporting, so one failing widget no longer took down the page.

## react-concurrent
In the planner, the employee search filtered a big list on the client. I used `useDeferredValue` for the query: the input updates immediately, and the heavy list re-renders with the deferred value at a lower priority, so typing never blocks. For switching between heavy tabs, `useTransition` kept the old tab interactive while the new one rendered.

## react-19
I migrated the resource planner to React 19 and Next.js 16 without pausing feature work: updated dependencies and fixed breaking changes in a branch, removed deprecated APIs, then shipped. After that we started using what React 19 offers: `ref` as a regular prop instead of `forwardRef`, `useActionState` for a couple of simple forms. Together with moving tables to TanStack Table and forms to React Hook Form, the UI loads about 30% faster by Lighthouse.

## react-patterns
For the healthcare portal's component library, which lived in a separate repository, we used compound components for complex pieces, for example `<Accordion>`, `<Accordion.Item>` and `<Accordion.Trigger>` sharing state through context, so CMS-driven pages could compose them freely. For variants we used a config: one `variant` prop mapped to generated styles instead of ten boolean flags like `isPrimary` and `isLarge`.

## vue-composition-api
<!-- выдумано: Vue-проекта нет в резюме — подставь свой -->
On an earlier Nuxt project, filter and pagination logic was spread across three mixins, and in a component you couldn't tell where `this.page` came from. Once two mixins even overwrote each other's `loading`. During the move to Vue 3 I rewrote them as composables, `usePagination` and `useFilters`, that return explicit refs. Name collisions disappeared, TypeScript inferred the types, and the logic became easy to test on its own.

## vue-reactivity
<!-- выдумано -->
A bug I hit after migrating to Vue 3: a colleague destructured a reactive object, `const { items } = reactive(state)`, and the list stopped updating, because destructuring pulls plain values out of the proxy. The fix was `toRefs`, or simply using `ref`. Since then the team preferred `ref` everywhere: it's explicit, and `.value` reminds you that the value is reactive.

## vuex-purpose
<!-- выдумано -->
On a Nuxt project we had Vuex with modules for the user, the cart and the catalog. Over time most of it turned out to be server data copied into the store. When we moved to Vue 3, we replaced Vuex with Pinia for the small amount of real client state and moved server data into composables with caching. Pinia dropped mutations as a separate concept and gave us proper TypeScript support.

## vue-deep-watch
<!-- выдумано -->
On an admin panel someone added a `deep: true` watcher on a big filters object with nested arrays to sync it with the URL. It fired on every tiny change and traversed the whole object each time, and the page got sluggish. I replaced it with a watcher on a getter that returns only the fields we need, `() => [filters.status, filters.page]`, and URL syncing became cheap.

## gen-rest
At EPAM I align API contracts with the backend before work starts: we agree on endpoints and DTOs in Swagger, so the frontend can build against mocks in parallel. On the healthcare portal, the NestJS layer over Drupal made the API resource-oriented and predictable, so the frontend didn't need to know Drupal's internals. When the CMS changed its data contract, only the mapping in NestJS changed, not the client.

## gen-put-patch
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would run into this on the planner: assigning a person to a project is an object with 15–20 fields (hours by period, role, rate, comment), and several managers edit it. If we save the whole object with PUT, two managers who opened the same assignment will wipe out each other's changes: the last PUT overwrites everything. I would switch to PATCH with only the changed fields, taken from `dirtyFields` in React Hook Form, and add a `version` field: the backend runs `UPDATE ... WHERE id = $1 AND version = $2`, and if 0 rows were updated, it returns 409. On 409 the frontend refetches the fresh data and shows that someone has already changed the assignment.

## gen-websockets
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
This is how I would do the live score on the hockey platform: in a youth match the score changes once every few minutes, and a match page has a few hundred people at most at the same time, with a peak of 3,000 visitors a day. Running a WebSocket server for that, holding connections and thinking about scaling between instances is weeks of work for rare events. I would take polling with TanStack Query and a `refetchInterval` of 15 seconds, only on the page of a match in progress, paused in a hidden tab and stopped when the match is over: it would take a day of work and give, for a couple of hundred viewers, under a thousand light requests a minute. I would move to WebSocket or SSE if we got a chat, an online protocol for referees, or if a 15-second delay became critical.

## gen-merge-rebase
On the healthcare portal project, with 8 frontend developers, the rule was: rebase your feature branch on main before the merge request, then squash-merge. History stayed linear, every feature was one commit, easy to find and revert. Rebase only your own branches, never shared ones.

## gen-design-patterns
The pattern I used most deliberately is an adapter (mapper) layer. In the healthcare portal's NestJS service we mapped raw Drupal responses into clean DTOs, so the frontend never saw CMS internals. When the CMS changed its data contract, I migrated the user account area by changing the mappers, and the React components didn't change at all. On the frontend I also use facades, like a single `api` module that hides axios and interceptors.

## ts-why
When I took over the planner, there were dozens of `any`s, and bugs like "undefined is not a function" reached production whenever the backend renamed a field. I removed every `any`, typed the API responses and turned on strict mode. The biggest win was refactoring: during the React 19 and TanStack Table migration, the compiler pointed to every place that needed a change. The cost is time spent on types and a learning curve, but on a project you maintain for years it pays off fast.

## ts-any-unknown-never
While removing every `any` from the planner, the rule was: anything from outside (API responses, `JSON.parse`, `catch (e)`) is `unknown` until it's validated or narrowed. And I use `never` for exhaustive checks: in a `switch` over assignment statuses, the `default` branch assigns to `never`, so when the backend added a new status, the build failed exactly where we had to handle it.

## ts-generics
In the planner I wrote a generic table wrapper over TanStack Table, `DataTable<TRow>`, where columns, sorting and row actions are typed by the row type, so `row.original` is fully typed in every cell. Same with a small `useApiQuery<TResponse>` hook. One component serves the employees, projects and assignments tables without a single `any`.

## ts-discriminated-unions
The learning modules had several question types: single choice, multiple choice, drag-and-drop matching, free text. I modeled them as a discriminated union on `type`, so in the renderer `switch (question.type)` narrowed the shape: for `dragdrop` TypeScript knew about `pairs`, for `single` about `options`. Plus an exhaustive `never` check, so a new question type from the CMS forced us to handle it everywhere.

## ts-strict-config
You can't turn on `strict` in a legacy project in one day. In the planner I enabled flags one at a time: first `noImplicitAny`, then `strictNullChecks`, which found real bugs with optional API fields, and `noUncheckedIndexedAccess` at the end. Each step was its own merge request, so it never blocked feature work.

## ts-runtime-validation
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
TypeScript types disappear at runtime, and the backend can still send something unexpected. On one project we validated forms and critical API responses with Zod and inferred types from the schemas with `z.infer`, so there was one source of truth. On another we normalized server settings field by field and replaced anything missing or of the wrong type with a default, so bad data never crashed the UI.

## perf-web-vitals
My best example is the player and team catalog on the hockey platform. The page rendered every player at once, and the HTML was 26–28 MB. I moved it to server-side pagination with filters loaded on the client and kept the pages indexable. FCP went from 2.3 to 0.3 seconds, LCP from 2.8 to 0.5, and the Lighthouse score from 39 to 78. I measured before and after on the same throttling profile, so the numbers are comparable.

## perf-bundle
On the healthcare portal, the interactive learning modules chunk was 10 MB. The bundle analyzer showed that images and animations were imported straight into the code and inlined into the JS. I moved all static assets to the CDN and loaded them by URL, and the modules themselves were lazy-loaded with dynamic imports. The chunk went from 10 MB to 78 KB.

## perf-images
On the healthcare portal, all static assets, images included, were served by the Node containers with no compression and no caching. I moved them to a CDN using Next.js `assetPrefix`, a Dockerfile step and a shell script that uploads the build. Over 95% of outgoing traffic moved off the frontend service, about 17 TB a year. On top of that: modern formats through `next/image`, explicit sizes to avoid layout shift, and `loading="lazy"` below the fold.

## perf-long-lists
I've solved this two ways. On the hockey platform, the catalog of 10,000+ players got server-side pagination, because people search and filter rather than scroll through everything, and it was better for SEO. In the planner, where one view showed a long list of employees, I used virtualization and rendered only the visible rows. The choice depends on whether users really need the whole list on screen.

## code-debounce
In the hockey platform catalog, every keystroke in search fired a request, and responses could arrive out of order. I added a 300 ms debounce on the query and cancelled the previous request with `AbortController`; TanStack Query hands you the `signal` for that. Server load dropped and the flicker of stale results disappeared. Throttle I used for scroll handlers, like the sticky header.

## perf-caching
The CDN story is the main one. On the healthcare portal, static assets had no caching headers. After the move to the CDN, hashed files from `_next/static` got `Cache-Control: public, max-age=31536000, immutable`, and HTML stayed `no-cache` with revalidation, so a new deploy shows up immediately but assets are never downloaded twice. On the client, TanStack Query added a cache for API data with a `staleTime` per query.

## perf-web-workers
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would move the Excel export of the client table in the ERP system to a worker: large clients have 5–10 thousand document rows, and building an xlsx on the main thread would take 2–4 seconds, during which the tab doesn't react to clicks. The main thread passes the array of rows with `postMessage`, the worker builds the file with a library and returns a `Blob`, while the page shows progress and stays alive. For large volumes I would pass the data as a transferable `ArrayBuffer` to avoid copying it, and terminate the worker after the export so it doesn't hold memory.

## perf-critical-path
On the hockey platform, public tournament pages were client-rendered on Create React App: users saw a blank page until the bundle loaded and the data arrived. I made the case for migrating to Next.js 14 with SSR, and we did it as a team. HTML now arrived with content, first paint got much faster, and the pages were indexed. Then the usual: preloading the main font, deferring third-party scripts, code-splitting heavy admin modules.

## perf-fonts
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On pharma landing pages, fonts came from a third-party CDN, which meant an extra connection and invisible text while loading. I self-hosted them in `woff2`, subset to Latin and Cyrillic, added `font-display: swap` and preloaded only the main weight. In Next.js, `next/font` does all of this automatically, including size-adjusted fallbacks that prevent layout shift.

## br-pwa
I built one myself: this interview trainer. It's a static app on GitHub Pages with a web manifest, a service worker with a network-first strategy, so updates arrive right away and it still works offline, and progress stored in IndexedDB. On iPhone it installs through "Add to Home Screen" and runs full screen. The iOS limitations I ran into: there's no install prompt, the installed app's storage is separate from Safari, and push notifications only work for installed apps.

## br-observers
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On the financial-literacy portal we used `IntersectionObserver` to lazy-load images, animate blocks as they appear, and for analytics: a banner counted as "seen" only when half of it was visible for a second. In the planner I used `ResizeObserver` so charts and table columns recalculated when the side panel collapsed, because `window.resize` doesn't fire in that case.

## br-fetch-abort
In the planner, switching filters quickly caused a race: a slow old request could finish after the new one and overwrite the result. With TanStack Query the key includes the filters and the fetcher gets an `AbortSignal`, so outdated requests are cancelled. Before Query I did it by hand: an `AbortController` in the effect and `abort()` in the cleanup.

## sec-xss
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On the healthcare portal a lot of content came from the CMS as HTML, and editors could paste anything. Rendering it with `dangerouslySetInnerHTML` directly was a risk. We sanitized it with DOMPurify (`isomorphic-dompurify`, so it works during SSR too) using an allowlist of tags and attributes, then parsed it into React elements with `html-react-parser`, so links and images went through our own components.

## sec-cors
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
In local development our SPA ran on localhost and the API on a dev server, so the browser blocked requests by CORS. Instead of asking the backend to allow localhost, I set up the Vite dev server proxy: the browser calls `/api` on the same origin and Vite forwards it to the dev backend. In production the frontend and the API are on one domain, so no CORS is needed at all.

## sec-auth-tokens
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
The planner uses SSO through Keycloak. We didn't keep tokens in localStorage, where any XSS could read them. Authentication goes through the backend, which keeps the session in an httpOnly, Secure, SameSite cookie, and the frontend just sends requests with credentials. On a 401 we redirect to the SSO login.

## sec-clickjacking-misc
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
A few things from practice beyond XSS. Bot protection: on one project lead forms got spammed, and we added Yandex SmartCaptcha plus server-side rate limiting. Dependency hygiene: `npm audit` in CI and regular updates. And never trusting the client: role checks in the hockey platform's UI were only for UX, and real access control lived on the backend.

## arch-rendering
I've used all of them. On the hockey platform, public tournament pages moved from CSR to SSR for SEO and first paint, while the admin and referee interfaces stayed client-side: no SEO needed, heavy interactivity. On the healthcare portal, CMS content pages were statically generated with revalidation (ISR), so editors' changes appeared within minutes without a rebuild, while account pages were SSR. My rule: decide per page, based on how often the data changes and whether it needs SEO.

## arch-hydration
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would expect a hydration mismatch on the hockey platform after the move to SSR, in the match schedule: the server renders time in UTC and the browser in the user's time zone, so a match at 18:00 in Yekaterinburg becomes 13:00 on the server. I would format dates in one fixed tournament time zone both on the server and on the client, with `Intl.DateTimeFormat` and an explicit `timeZone`. Two more sources I would check: random IDs from `Math.random()` instead of `useId`, and reading `localStorage` right in render, which should move to `useEffect`. I would catch such errors by console warnings in dev mode and by hydration errors in Sentry in production.

## arch-rsc
On the healthcare portal's Next.js app with the App Router, pages are server components by default: they fetch from the NestJS layer directly, and their code never ships to the client. Interactivity (forms, learning modules, the theme switcher) lives in small `'use client'` islands. The main lesson: keep the client boundary as low in the tree as possible, because everything below it becomes client JavaScript.

## arch-micro-frontends
On the healthcare portal the frontend lived inside the Drupal monolith, and that slowed everything down: shipping a frontend change meant deploying the CMS. I initiated extracting it into a standalone Next.js app with a NestJS layer over the CMS API. We discussed micro-frontends and decided against them: one team, one product. What we actually needed was deploying the frontend independently from the CMS, and micro-frontends would have added complexity without a benefit.

## arch-project-structure
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
On my recent projects we use Feature-Sliced Design or a lighter version of it: `app`, `widgets`, `features`, `entities`, `shared`, and layers only import from below. On a legacy project we moved to it gradually: new code went into the new structure, old components moved when someone touched them, and a lint rule blocked imports in the wrong direction. The biggest win is that it's always obvious where new code goes.

## arch-design-system
The healthcare portal's component library lived in a separate repository and was published as a package. Tokens (colors, spacing, typography) were CSS Custom Properties generated from SCSS maps, so theming worked at runtime from the admin panel. Components were accessible by default, and variants were defined in a config. The pain point was versioning across two repos: every fix needed a release and a version bump in the app.

## arch-observability
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
This is how I would set up observability on the healthcare portal: Sentry for frontend and NestJS BFF errors, source maps uploaded to Sentry from CI and never published to the CDN, every deploy marked with a release tag, so you can see at once which release brought an error. With 300 thousand visitors a month I would set the tracing sample rate to about 10 percent, to stay within the plan limits. For performance I would collect real Web Vitals with the `web-vitals` library, split by page and device, because Lighthouse on a laptop and the p75 LCP of real users on phones can differ by 2–3 times. Alerts: a growing error rate after a release, and p75 LCP above 2.5 seconds.

## arch-feature-flags-cicd
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
On the healthcare portal the GitLab CI pipeline ran lint, type checks, tests and the build on every merge request, then built a Docker image and uploaded static assets to the CDN. I would add feature flags for risky changes like the new theming: the flag lives in the CMS config, the code ships switched off, then it's turned on for one page, then for a section, and if something breaks, the flag is switched off from the admin panel in a minute, without rolling back the release. After the full rollout I would delete the flag and the old code branch within a sprint, otherwise in half a year there would be a couple of dozen of them and nobody would remember which ones are still needed.

## test-strategy
When I inherited the planner, there were no tests at all. I set up Vitest and React Testing Library and started where bugs were most frequent and most expensive: business logic, like hours and date calculations for assignments, as unit tests, then integration tests of key screens with a mocked API. A pre-commit hook runs ESLint, type checks and tests. We ended up with 80+ test files and about 90% coverage, but the real result was that refactorings like the React 19 migration went through without regressions.

## test-rtl
In the planner tests I follow the Testing Library approach: test what the user sees and does. Find elements by role and label, `getByRole('button', { name: 'Save' })`, type with `userEvent`, and assert on the visible result, not internal state. A nice side effect: if a test can't find an element by role, that's usually an accessibility problem in the component.

## test-mocking
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
In the planner we mock at the network boundary: the API client is mocked and integration tests get realistic fixtures, so components, hooks and TanStack Query run for real. We don't mock our own components or hooks. For dates we use fake timers, because a lot of the logic depends on the current week.

## test-hooks
I test the planner's custom hooks built on TanStack Query with `renderHook` and a wrapper that creates a fresh `QueryClient` with `retry: false` for every test. Otherwise the cache leaks between tests and failing requests retry for seconds. Pure logic I pull out of hooks into plain functions and unit-test separately, which is simpler than testing it through a hook.

## test-e2e
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
The healthcare portal had 9 QA engineers, and the main e2e coverage was theirs. On my side I would add Playwright smoke tests for the critical path: log in, open a learning module, answer the drag-and-drop questions, get the PDF certificate. That's 5–6 scenarios that would take about three minutes in CI before every release. To keep them from being flaky: locators by role and text, `data-testid` only where there's no role, no fixed `waitForTimeout`, a separate test user with prepared data, and a state reset before each run.

## a11y-basics
On the healthcare portal I built the accessible version for visually impaired users: larger fonts and high contrast, full keyboard navigation, visible focus, ARIA where native elements weren't enough, and focus management in modals. I tested with VoiceOver and keyboard only. The biggest findings weren't exotic: inputs without labels, `div`s used as buttons, and images without `alt`.

## a11y-aria
The trickiest case was the drag-and-drop questions in the learning modules, which are unusable with a keyboard or a screen reader out of the box. I added a keyboard alternative: focus an item, Space to pick it up, arrows to move, Space to drop, with an `aria-live` region announcing "Item moved to position 3". But my first rule is native elements first, and ARIA only when there's no native option.

## a11y-focus
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
In the learning modules I used a focus trap in modals (`focus-trap-react`): Tab stays inside, Escape closes, and on close focus returns to the button that opened the modal. On route changes in the SPA we moved focus to the new page's main heading, otherwise screen reader users don't notice that the page changed.

## tool-bundlers
<!-- основа: код рабочих проектов, привязка к проекту додумана -->
I've worked with both. The financial-literacy portal was on Create React App with webpack: the dev server took about a minute to start, and HMR was slow. Newer projects are on Vite: instant start because it serves native ES modules in development, and Rollup for the production build. When migrating, the main work was environment variables (`process.env` to `import.meta.env`) and a few CommonJS-only dependencies.

## tool-tree-shaking-splitting
On one project the bundle analyzer showed all of `lodash` in the main chunk because of `import _ from 'lodash'`. Switching to `lodash-es` with named imports let tree shaking drop the unused code. For code splitting, the healthcare portal's learning modules and the heavy admin pages on the hockey platform were loaded with dynamic `import()`, so a regular visitor never downloads them.

## tool-monorepo
On the healthcare portal project the component library lived in a separate repo, and that hurt: to fix a button you opened a merge request in the library, waited for a release, bumped the version in the app, and only then saw the fix in context. I proposed a monorepo with pnpm workspaces, so the app uses the library from source. If I were setting it up from scratch today, I'd start with a monorepo and Turborepo or Nx for build caching.

## tool-linting
On the healthcare portal project, broken builds and untyped code kept landing in shared branches and blocking 8 frontend developers. I initiated and rolled out ESLint, Prettier and Husky with lint-staged: a pre-commit hook runs lint, type check and tests on changed files, and CI repeats the checks. I introduced it step by step: warnings first, then one big auto-format commit, then errors. After that, broken builds stopped blocking teammates.

## beh-tell-about-project
The most complex one was the healthcare portal: 300K+ visitors a month, 8 frontend developers, and a frontend living inside a Drupal monolith. I made the case for extracting it into a standalone Next.js app with a NestJS layer over the CMS API and took part in the design and implementation. In parallel I moved static assets to a CDN, which took over 95% of outgoing traffic off the frontend service, about 17 TB a year, and built theming the business can change from the admin panel. The hard part wasn't one technology. It was changing the architecture of a live, high-traffic product while 8 people kept shipping features.

## beh-disagreement
On the internal planner, the client and the tech lead wanted Next.js. I was against it: the whole app is behind a login, SEO isn't needed, SSR gives nothing, and complexity and the bundle grow. I brought my arguments, but first I listened to theirs: almost their whole team writes in Next.js, and people who move between projects need to land in a familiar structure. In the end we took Next.js without SSR, I kept an eye on the bundle size, people from other teams joined the project without ramp-up time, and later I upgraded it to Next.js 16 without any drama.

**Takeaway:** a decision isn't only about the runtime and the bundle, it's also about what the team works with. Now I ask for the context first and argue about technology second.

## beh-code-review
I review in order: does it solve the task, is it correct on edge cases (empty data, errors, loading), then architecture, and only then style, which should be the linter's job anyway. I mark comments by priority, blocker or nit, and explain why, often with a link or a snippet. On the healthcare portal project, once formatting was automated, reviews became about logic instead of commas, and they got faster.

## beh-mentoring
On the hockey platform I onboarded a junior developer. Instead of handing over documentation, we paired on a small real task in the first week. Then I gave tasks slightly above their level with a clear definition of done and reviewed the code with explanations, not just "fix this". After about two months they were shipping small features on their own. At EPAM I also do onboarding and technical interviews.

## beh-estimation
I break a task into pieces no bigger than a day (API, UI, states, tests), estimate each one and add a buffer for unknowns. If there's a big unknown, I start with a short time-boxed spike. On the planner I was the only frontend developer, so I learned to say early: "this is 5 days, not 3, because the API isn't ready, and here's what we can cut". Raising a risk on day one is always better than on the deadline.

## beh-tech-debt
The planner is my main example: an outdated codebase, no tests, `any` everywhere. Instead of asking for a "refactoring sprint", I bundled improvements with features: whenever I touched a screen, I moved it to TanStack Query and covered it with tests. The big migration to React 19 and Next.js 16 happened without pausing feature work. And I backed it with numbers (the UI loads 30% faster, duplicate requests are gone) so the business could see the value.

## nest-what
On the healthcare portal, we built the BFF over Drupal on NestJS rather than plain Express, and the reason was the team, not speed. Eight frontend developers were going to touch this layer, and most of them had never written a backend. Nest gives one structure everyone follows: a module per CMS content type with a controller, a service and a mapper, DTOs with validation and Swagger generated from them. A new person could open any module and know where things are. With Express we would have had to invent and enforce that structure ourselves.

**Takeaway:** Nest's value is the conventions (modules, DI, DTOs), which matter most when many people work on one codebase.

## be-bff
The main architecture change on the healthcare portal. The frontend lived inside the Drupal monolith, and components read raw CMS JSON: `field_*` names, nested `relationships`, the `included` array. When an editor renamed a field in the CMS, pages broke in several places at once. I proposed moving the frontend into a standalone Next.js app with a NestJS BFF between it and Drupal, and took part in designing it. The BFF maps CMS data into typed models, and one endpoint gives a page everything it needs (content, menu, related materials) instead of several calls from the browser. Now a CMS format change is fixed in one mapper in the BFF, and the UI doesn't notice.

**Takeaway:** a BFF is a buffer: the source can change shape, and the frontend contract stays the same.

## be-api-contracts
On the healthcare portal, the CMS team changed the contract for user data, and the user account area depended on it end to end. I did the migration: new DTOs and mapping in the NestJS BFF plus the React client. The key was not to switch everything at once. For a while the BFF mapper accepted both the old and the new CMS format and returned the same response to the frontend, so the client could be updated separately and the old branch removed after the CMS fully switched. Users didn't see any breakage. The frontend types came from the BFF's Swagger spec, so every field change showed up as a TypeScript error in the client, not as a bug in production.

**Takeaway:** expand and contract: support old and new formats for a while, then remove the old one.

## nest-validation
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
In the BFF for the personal account on the healthcare portal I would run every incoming body through a global `ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true` and `transform: true`, and describe DTOs with `class-validator`. `whitelist` matters more than it seems: a profile form of 15–20 fields is assembled from client state, and if someone accidentally sends extra fields like `role` or `internalId`, without the whitelist they go straight to the CMS. I would keep the same rules on the client in Zod schemas for React Hook Form, so the user sees the error before the request (for example, a phone number in the wrong format), while the server still checks everything again.

**Takeaway:** client validation is for convenience, server validation is for safety, and you need both.

## nest-guards
<!-- основа: резюме (ролевой доступ на хоккейной платформе), пример на Nest додуман -->
On the hockey platform I built role-based access: admins, tournament organizers, referees and team representatives saw different modules and could do different things. Checks were on two levels: routes (a referee can't open the document review section) and actions (a team representative sees a protocol but can't confirm it). We kept one role-to-permission map, and both the UI and the backend checked against it. Hiding a button is only for convenience, and the real check is on the server. In NestJS this is exactly a guard: a `@Roles()` decorator on the handler and a `RolesGuard` that reads it through `Reflector` and compares it with the user's roles from the session.

## be-monolith-microservices
The healthcare portal is my example of a careful split. The frontend left the Drupal monolith, but we didn't cut it into dozens of services. The Next.js app, the UI kit and the styles became separate packages in a private npm registry, and the visually impaired mode was a separate micro-frontend because it had its own release cycle and requirements. The cost showed up quickly: changing a button meant releasing the UI kit and then bumping its version in every app. So we split out only parts with a real reason to live separately, and kept the rest together.

**Takeaway:** split where release cycles or owners really differ. Otherwise you pay for the split with versioning and coordination.

## docker-multistage
When I moved static assets to a CDN on the healthcare portal, the Dockerfile changed too. The build stage builds Next.js, and the deploy script uploads `.next/static` with hashed file names to the CDN. The runtime stage gets only what the server needs to run, so images and static files are no longer served by the Node containers. Over 95% of outgoing traffic moved off the frontend service, about 17 TB a year, and the image got lighter.

**Takeaway:** the final stage should contain only what the running process needs. Everything else stays in the build stage or goes elsewhere (CDN).

## docker-dockerfile
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
Reviewing a Dockerfile on the healthcare portal, I would check two things first. The first is the order of layers: if `COPY . .` comes before `npm ci`, any code change invalidates the dependency layer, and CI installs packages from scratch every time. For a Next.js app with a couple of hundred dependencies that's 2–3 minutes per build, and if you move `COPY package*.json` and `npm ci` above copying the sources, the layer comes from the cache and the build gets almost twice as fast. The second is the start command: `CMD npm start` puts npm between the system and Node, `SIGTERM` doesn't reach the app during a rollout, the container is killed by a 30-second timeout, and some requests are cut off. So: the exec form `CMD ["node", "server.js"]` and handling `SIGTERM` for a graceful shutdown. Plus multi-stage: build in one image and put only the Next.js standalone output into the final one, which would cut the image from about a gigabyte to a couple of hundred megabytes.

## be-caching
CDN caching on the healthcare portal is the clearest example. Next.js puts a content hash in static file names, so a file with a given name never changes. These files got `Cache-Control: public, max-age=31536000, immutable`: the browser and the CDN keep them for a year and don't even revalidate. HTML stayed `no-cache` with revalidation, so a new deploy is visible right away: new HTML points to new file names. There's no invalidation problem here at all, because the name changes with the content.

**Takeaway:** the easiest cache to invalidate is one you never need to invalidate: put the version in the file name.

## sql-pagination
On the hockey platform, the catalog page weighed 26–28 MB: the PHP backend sent all records at once, and filtering happened on the client. I rebuilt it with pagination on the server and moved filter options to a separate endpoint, so the page loads one page of results and the filter list separately. Public pages had to stay indexed, so I kept regular page numbers in the URL (`?page=3`) rendered on the server, not infinite scroll. LCP went from 2.8 to 0.5 s, FCP from 2.3 to 0.3 s, and Lighthouse from 39 to 78. Here `OFFSET` was fine: the catalog is a few thousand rows. On a table with millions of rows I would use keyset pagination.

## sql-indexes
<!-- гипотетически: «как бы я сделал» на реальном проекте -->
I would deal with this on the hockey platform after moving the catalog to server-side pagination: the next bottleneck would be in the database. The query "players of a tournament for a season, sorted by last name" over 10 thousand players and tens of thousands of entries does a Seq Scan without an index, and that's a hundred or two milliseconds on every catalog page. I would run `EXPLAIN ANALYZE`, see the Seq Scan and an in-memory sort, and add a composite index `(tournament_id, season_id, last_name)`: first the columns with equality in `WHERE`, then the sort column, so Postgres both filters and returns rows already sorted. The plan should show an Index Scan without a separate Sort, and the query time should drop to a few milliseconds. And I would add indexes only for real queries from the logs, because every extra index slows down inserts.

## node-errors
In my ru-a11y-toolkit, the CLI that audits pages in CI has separate exit codes: `0` means no violations, `1` means the audit found accessibility problems, and `2` means the audit couldn't run at all (the page didn't open, Chromium crashed, the config is broken). Without this, CI can't tell "the site has a11y issues" from "the tool is broken", and people start ignoring red builds. In the code, expected errors (a page failed to load) are caught and go to the report, unexpected ones go up to a top-level handler that prints a clear message and sets `process.exitCode = 2`. I use `exitCode` instead of `process.exit()` so the HTML and JUnit reports have time to be written.

**Takeaway:** a CLI's exit codes are its API for CI. Different failure types need different codes.

## node-threads
<!-- основа: резюме (CLI на Puppeteer), детали про параллельность додуманы -->
The ru-a11y-toolkit CLI audits many pages, and at first I thought about worker threads to speed it up. Then I looked at where the time goes: the heavy work happens in Chromium, which is a separate process anyway, and Node mostly waits for it. So the answer was not threads, but limited concurrency: several pages open in parallel through a small queue (about 4 at a time), so the machine doesn't run out of memory. Worker threads are for CPU work in JavaScript itself, and here there wasn't any.
