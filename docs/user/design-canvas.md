# T3 Design

Start from the app you already have. Save its screens onto one canvas, then ask as many agents as you like to work on them at the same time.

Open it from the sidebar (**T3 Design**) or the command palette (**Open T3 Design**). Each project has one canvas, split into as many pages as you like and shared by all of its threads. Inside a thread, the same canvas opens from the right panel's **+** menu or with `mod+alt+c`. T3 Design works on web and desktop, with every provider that can use T3 Code's tools. On mobile, each design an agent draws shows in the chat instead.

## Save screens from your app

1. Choose **Your app** and start it, or pick a server that is already running.
2. Go to the screen you want, just as you would in a browser. Sign in or open a menu first if that is what you want to capture.
3. Choose **Save this screen**.

A saved screen is a real page, not a picture, so you can point at its parts and agents can edit it. It is a copy: your app and its code stay as they are.

With each screen you save, **Design system** collects the colors, type, corners, and shadows your app really uses. Agents read it, so new screens match the rest.

You can also start with an empty screen, duplicate one, or ask an agent to save the screens for you.

## Organize with pages

Give each flow, feature, or round of ideas its own page. Choose **+** next to **Pages** to add one, and right-click a page to rename, duplicate, reorder, or delete it. Deleting a page takes its designs with it, and **Undo** brings all of them back.

To move something, right-click it and choose **Move to page**. `Page Up` and `Page Down` switch pages. Agents see the pages too, so you can ask one to sort your screens or to draw on a page by name.

## Add images and files

Drop files onto the canvas, paste a copied image, or press `I` to choose some. Logos, photos, moodboards, fonts, briefs, and spreadsheets can all sit next to your designs. Images and videos show as they are, and anything else shows as a card. Each file can be up to 50 MB.

Select what you added and say what to make from it: "a landing page in this style, with this logo". Agents can look at the images, read text files, and place your files in the pages they draw. An agent with full access can also add files from your computer or your project.

## Ask agents for changes

Select what you want to work on and say what should change. The request bar always names the subject:

- **One or more screens**: Click a screen. Shift-click adds more.
- **One part of a screen**: Double-click it, or press `C` and click it.
- **The whole page**: Select nothing.

Each request starts a new agent unless one is already working on the same screens. You do not have to wait: select another screen and ask for something else. The list on the left shows every agent, what it works on, and whether it needs you. Click one to read along or reply. Each agent is an ordinary thread, so you also find it in the sidebar.

Drawing changes only the canvas, never your project's files.

## Compare ideas

**Variations** draws more options next to the selected design. Choose **A separate agent for each** for ideas that differ more: every agent gets its own copy to work on.

- **Check other sizes**: Drag the right edge of a design, or pick a device width.
- **Try it**: Press `P` to scroll and click inside the pages, and `Esc` to go back.
- **Go back**: Right-click a design and open **Versions**. It lists the latest 20.

Star the designs you want to keep in the running. Agents can see the stars, so "combine the starred ones" works.

## Build one

Select it and choose **Build**. The agent reads the page and implements it with your project's own components. Add a note first to say where it belongs.

To use a design in another thread, right-click it, choose **Copy reference for a chat**, and paste it there. You can also copy or download its HTML.

## Good to know

- A saved screen keeps its look but not its scripts, so menus and forms in it no longer work.
- Two agents can change the same screen. The last version wins, and the others stay under **Versions**.
- A design keeps its own copy of the images in it. Deleting a file from the canvas does not change the designs that use it.
- Designs run sandboxed, away from your T3 Code session, like [visual replies](./html-renders.md).
- If the canvas is not offered, update the T3 server you are connected to.
