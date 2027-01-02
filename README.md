<h1 align="center">T3 Design</h1>

<p align="center">Design on the app you already have. Every agent gets its own idea. Build the one you pick.</p>

<p align="center">
  <a href="#try-it"><strong>Try it</strong></a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="./docs/user/design-canvas.md">User guide</a> ·
  <a href="https://github.com/manuelhernandezcarrasco/t3code/pull/1">The code</a> ·
  <a href="https://github.com/pingdotgg/t3code/discussions/34248">Upstream discussion</a>
</p>

> [!IMPORTANT]
> This is an **unofficial fork** of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with or endorsed by T3 Tools, Inc. For the official app, go to [t3.codes](https://t3.codes).

<p align="center">
  <img src="./.github/readme/design-hero.webp" width="100%" alt="A screen is saved from a running app onto a canvas, three agents redraw it at the same time, the results are compared side by side, and the chosen one is built into the app" />
</p>

<p align="center"><sub>Recorded in the real app with a demo project and sped up. The agents in this clip follow a script. <a href="#a-real-run">Here is a run with a real model.</a></sub></p>

T3 Design adds a design canvas to T3 Code. Save screens from your running app, ask several coding agents to redraw them at once, and compare the results as real pages. When you like one, an agent builds it in your project.

It uses the agents and subscriptions you already have.

## Why a canvas

Ask an agent for a better pricing page and you get one answer, already written into your code. To see a second idea, you undo the first.

On the canvas, ideas are cheap and sit next to each other. They start from your real screens and your real colors, so you are choosing between versions of your product and not between templates.

## From your app and back

### 1. Save the screens you want to change

Start your app from the canvas and use it as you would in a browser. Sign in, open the menu, get to the state you care about, then press **Save this screen**.

What lands on the canvas is editable HTML, not a picture. Your app and its code stay as they are.

<img src="./.github/readme/design-capture.webp" width="100%" alt="Starting the demo app from the canvas, saving its overview, incident and pricing screens, and seeing all three on the canvas" />

### 2. Put several agents on it

Pick **Variations** and give each idea its own agent. While they work, select another screen and ask for something else.

Every request is an ordinary T3 Code thread. Open it to read along, reply, or stop it.

<img src="./.github/readme/design-agents.webp" width="100%" alt="Three agents work on separate copies of one screen while two more requests go to other screens" />

### 3. Fix the small things yourself

Double-click any part to change its text, color, type, or spacing. The colors your app uses are offered first. Each edit is a new version, and undo only steps through your own changes, never an agent's.

<img src="./.github/readme/design-edit.webp" width="100%" alt="Rewriting a heading on the page, making it larger, and giving it the app's own brand color" />

### 4. Check every size

Preview a design at phone, tablet, and desktop width, one at a time or all together.

<img src="./.github/readme/design-preview.webp" width="100%" alt="The same design previewed at phone width and then at phone, tablet and desktop widths side by side" />

### 5. Build the one you like

Star it, press **Build**, and an agent reads the design and implements it with your project's own components and tokens.

<img src="./.github/readme/design-build.webp" width="100%" alt="Pressing Build on a starred design, reading the agent's thread, and opening the app with the new design in place" />

## A real run

The agents in the clips above follow a script, whatever model name is on the label. This one is Claude Haiku 5.5, one prompt and one press of **Build**, with nothing retouched:

> Make the Team plan the obvious choice. Keep the brand.

<img src="./.github/readme/design-real-run.webp" width="100%" alt="Three matching pages: the original pricing screen, the design Haiku drew with the Team plan highlighted, and the page that Build wrote" />

It drew the new version next to the original and left the original alone. Build then wrote it as a new page beside the old one, and the agent said so in its reply. If you want a page replaced, say that in a note before you build.

## Your design system, without setting one up

Each screen you save adds the colors, type, corners, and shadows your app really uses, with their CSS variable names. Agents read them before they draw. You can copy them as CSS variables, a Tailwind theme, or JSON.

<img src="./.github/readme/design-system.webp" width="100%" alt="The design system panel listing the demo app's colors with CSS variable names, its type sizes and its corner radii, next to the design Haiku drew" />

## Also on the canvas

|                     |                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------ |
| **Pages**           | Give each flow or round of ideas its own page. Search finds a design on any of them. |
| **Versions**        | Every change is kept. Go back to an old one, or put it beside the new one.           |
| **Notes and files** | Drop in logos, screenshots, fonts, or a brief. Agents can read them and use them.    |
| **Arranging**       | Snapping, alignment, groups, and locks. A locked design stays put, for agents too.   |
| **Copy and paste**  | Move designs between pages and projects, or paste one into a chat.                   |
| **Getting it out**  | Save a PNG, download the HTML, or copy the CSS or HTML of one part.                  |

The [user guide](./docs/user/design-canvas.md) covers all of it. Press `?` on the canvas for shortcuts.

## How it works

<img src="./.github/readme/design-how-it-works.webp" width="100%" alt="Diagram: screens are saved from your running app to the canvas, agents draw and revise on the canvas over MCP, and Build has an agent implement a design in your project" />

- **Agents get five tools.** They reach the canvas through T3 Code's own MCP server, so it is not tied to one provider.

  | Tool             | What an agent does with it                                              |
  | ---------------- | ----------------------------------------------------------------------- |
  | `design_list`    | See the pages, the designs, your notes and stars, and the design system |
  | `design_read`    | Read a design's HTML and look at it                                     |
  | `design_put`     | Draw a new design, or a new version of one                              |
  | `design_update`  | Move, resize, rename, group, or restore designs                         |
  | `design_capture` | Save a screen from the running app                                      |

- **Designs run in a sandbox.** Each one is an isolated frame that cannot reach your T3 Code session.
- **Hand edits leave the rest alone.** An edit rewrites only the element you touched in the HTML source. Everything else stays byte for byte. See [`designEdit.ts`](./apps/server/src/designEdit.ts).
- **It reuses what T3 Code has.** Requests are threads, the app runs in the existing browser preview, and the canvas syncs over the same connection as everything else.

## Try it

There are no installers yet, so you run it from source. You need one agent installed and signed in, such as [Claude Code](https://claude.com/product/claude-code) or [Codex CLI](https://developers.openai.com/codex/cli).

```bash
curl -fsSL https://vite.plus | bash   # the toolchain; it brings the right Node version

git clone --depth 1 -b t3-design/canvas https://github.com/manuelhernandezcarrasco/t3code.git t3-design
cd t3-design
vp i
vp run dev --home-dir ~/.t3-design
```

Open the pairing URL it prints, add a project, and choose **T3 Design** in the sidebar.

`--home-dir` keeps this fork's data away from an installed T3 Code. Keep it that way: database changes only go forward, so do not point the fork at your real T3 Code data.

On Windows, install the toolchain with `irm https://vite.plus/ps1 | iex`. The [development runbook](./docs/operations/00_development.md) has the details.

## Status

This is a working preview, not a release.

|                   |                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| **Web**           | Works. Everything on this page was recorded there.                                                   |
| **Desktop**       | Shares the web interface, but the canvas has not been tested in the desktop app yet.                 |
| **Phone**         | No canvas yet. Designs show up in the chat.                                                          |
| **Models**        | Run for real with Claude Haiku 5.5. Other providers use the same tools but have not been tried.      |
| **Saved scripts** | A saved screen keeps its look and loses its scripts, so its menus and forms do not work.             |
| **Permissions**   | Agents draw on the canvas by instruction, not by a lock. They keep the file access their thread has. |

## Getting this into T3 Code

We would like the canvas to live in T3 Code. People have asked for one in [this discussion](https://github.com/pingdotgg/t3code/discussions/34248), and that is the place to say whether you want it and what you would use it for.

T3 Code reviews small, focused changes and wants features agreed on first. So this branch is the working reference, not one giant pull request. If the maintainers want it, we will split it up and add the phone apps.

## The rest is T3 Code

Threads, remote access, git, and support for so many agents all come from [T3 Code](https://github.com/pingdotgg/t3code) and the people who build it. If you want those and not the canvas, [install the official app](https://t3.codes/download). Report bugs in T3 Code itself [upstream](https://github.com/pingdotgg/t3code), and canvas bugs on [our pull request](https://github.com/manuelhernandezcarrasco/t3code/pull/1).

- [All docs](./docs/README.md)
- [Architecture](./docs/internals/01_architecture.md)
- [Contributing](./CONTRIBUTING.md)

## License

The source code is licensed under the [MIT License](./LICENSE).

The T3 Code name, wordmark, logos, and application icons are trademarks of T3 Tools, Inc. and are not covered by that license. This project is unofficial and claims no rights to them. See [TRADEMARK.md](./TRADEMARK.md).
