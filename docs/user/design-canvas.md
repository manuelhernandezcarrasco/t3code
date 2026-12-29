# Design canvas

Compare several designs side by side before anything is built. Agents draw each option as a real HTML page on a canvas that belongs to the thread. You comment on what you see, and then have the one you like built in your project.

Open it from the right panel's **+** menu, the command palette (**Open design canvas**), or with `mod+alt+c`. It works on web and desktop, with every provider that can use T3 Code's tools. On mobile, each design shows in the chat instead.

## Get designs

Ask in the chat, as in "design three pricing pages on the canvas". Options for the same screen sit together under one name. To have several ideas drawn at the same time, or by different models, ask for one [subagent](./subagents.md) per idea: they all draw on the same canvas.

Nothing in your project changes while you design, so this works in plan mode too.

## Change what you see

Select one or more designs and say what should change. The message goes to the chat's agent with the design attached, and the new version replaces the old one in place.

- **Point at a part**: Double-click an element, or press `C` and click it, to comment on only that part.
- **Get more options**: **Variations** draws more next to the selected design. Choose **A separate agent for each** for ideas that differ more.
- **Check other sizes**: Drag the right edge of a design, or pick a device width.
- **Try it**: Press `P` to scroll and click inside the pages, and `Esc` to go back.
- **Go back**: Right-click a design and open **Versions**. It lists the latest 20.

Star the designs you want to keep in the running. Agents can see the stars, so "combine the starred ones" works.

## Build one

Select it and choose **Build**. The agent reads the page and implements it with your project's own components. Add a note first to say where it belongs.

To use a design in another thread, right-click it, choose **Copy reference for a chat**, and paste it there. You can also copy or download its HTML.

## Good to know

- Side chats and subagents share the canvas of the thread they started from. A forked thread starts with an empty one.
- Designs run sandboxed, away from your T3 Code session, like [visual replies](./html-renders.md).
- If the canvas is not offered, update the T3 server you are connected to.
