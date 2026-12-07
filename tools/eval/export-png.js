// Converts the evaluation figures from SVG to PNG (Role 5).
//
//   npm run figures:png     # runs this file in Electron, which the client already uses
//
// Why: the report links SVG figures, which stay sharp, but some Markdown-to-PDF
// exporters and slide tools cannot embed SVG. The PNGs are drawn at twice
// the SVG size, enough for print and for a full-width slide. Electron is used
// because it is already installed for the desktop client, so this needs no
// new dependency; it renders the SVG in a hidden window and saves a capture.

import { app, BrowserWindow } from "electron";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../../docs/report/figures/", import.meta.url));
const SCALE = 2;

app.disableHardwareAcceleration();   // offscreen capture needs no GPU

app.whenReady().then(async () => {
    try {
        const files = readdirSync(DIR).filter(name => name.endsWith(".svg"));
        // One hidden window for every figure: starting a renderer process
        // per file is slower and fails in some sandboxed shells.
        const win = new BrowserWindow({ show: false, useContentSize: true, webPreferences: { offscreen: true } });
        for (const name of files) {
            const svg = readFileSync(DIR + name, "utf8");
            const width = Number(svg.match(/width="(\d+)"/)[1]);
            const height = Number(svg.match(/height="(\d+)"/)[1]);
            win.setContentSize(width * SCALE, height * SCALE);
            await win.loadFile(DIR + name);
            // Zooming scales the SVG as a vector, so the PNG has no blurry pixels.
            win.webContents.setZoomFactor(SCALE);
            await new Promise(resolve => setTimeout(resolve, 150));   // let it repaint
            const image = await win.webContents.capturePage();
            const png = image.resize({ width: width * SCALE, height: height * SCALE }).toPNG();
            writeFileSync(DIR + name.replace(/\.svg$/, ".png"), png);
            console.log(`docs/report/figures/${name.replace(/\.svg$/, ".png")}`);
        }
        win.destroy();
        app.quit();
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});
