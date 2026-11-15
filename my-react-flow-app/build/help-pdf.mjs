import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import PDFDocument from 'pdfkit';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SVGtoPDF from 'svg-to-pdfkit';

export const HELP_PDF_PATH = '/help/kennisbaas-manual.pdf';
const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const INK = '#292524';
const MUTED = '#57534e';
const RULE = '#e6dfd3';
const LINK = '#315a75';
const MARGIN = 48;
const BODY_SIZE = 10.5;
const LINE_GAP = 3;
const ROLE_LABELS = { admin: 'Admins', owner: 'Team owners' };

// Compile just the public help modules. Their extensionless imports and shared
// JSX figures use the same resolution and automatic JSX runtime as the app.
// Nothing from App, authentication, stores or a knowledge base enters this graph.
async function loadHelpContent(root) {
  const require = createRequire(path.join(root, 'package.json'));
  const result = await build({
    absWorkingDir: root,
    stdin: {
      contents: [
        "export { MANUAL_TABS, sectionNumbers } from './src/help/manual.js';",
        "export { RELEASES, CURRENT_VERSION, formatReleaseDate } from './src/help/releases.js';",
        "export { parseInline, plainText } from './src/help/markup.js';",
        "export { Figure } from './src/help/figures.jsx';",
      ].join('\n'),
      resolveDir: root,
      sourcefile: 'help-pdf-content.js',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    jsx: 'automatic',
    alias: { '@': path.join(root, 'src') },
    metafile: true,
    plugins: [{
      name: 'help-pdf-node-react',
      setup(builder) {
        // Data-URL modules cannot resolve bare package imports. Keep React's
        // existing Node instance, addressed by its resolved absolute file URL.
        builder.onResolve({ filter: /^react(?:\/.*)?$/ }, ({ path: specifier }) => ({
          path: pathToFileURL(require.resolve(specifier)).href,
          external: true,
        }));
      },
    }],
  });
  const source = result.outputFiles[0].text;
  const content = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const files = Object.keys(result.metafile.inputs)
    .filter((file) => file !== 'help-pdf-content.js' && !file.startsWith('node_modules/'))
    .map((file) => path.resolve(root, file));
  return { content, files };
}

/** Generate the complete public manual as a Buffer, without writing a binary to source. */
export async function generateHelpPdf({ root = DEFAULT_ROOT, onSourceFiles = () => {} } = {}) {
  const { content, files } = await loadHelpContent(root);
  const { MANUAL_TABS, RELEASES, CURRENT_VERSION, sectionNumbers, formatReleaseDate, parseInline, plainText, Figure } = content;
  const fonts = {
    body: path.join(root, 'public/fonts/Overpass-VariableFont.ttf'),
    italic: path.join(root, 'public/fonts/Overpass-Italic-VariableFont.ttf'),
    heading: path.join(root, 'public/fonts/Overpass-VariableFont.ttf'),
  };
  onSourceFiles([...files, ...Object.values(fonts)]);

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, right: MARGIN, bottom: 54, left: MARGIN },
    bufferPages: true,
    font: fonts.body,
    info: {
      Title: 'Kennisbaas manual',
      Author: 'Kennisbaas',
      Subject: `Complete manual, keyboard shortcuts and release history through ${CURRENT_VERSION}`,
      Creator: 'Kennisbaas help',
    },
  });
  for (const [name, file] of Object.entries(fonts)) doc.registerFont(name, file);
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  // Attach a rejection handler immediately; rendering below can also throw.
  output.catch(() => {});

  try {
    const width = doc.page.width - MARGIN * 2;
    const pageBottom = () => doc.page.height - doc.page.margins.bottom;
    const ensureSpace = (height) => {
      if (doc.y + height > pageBottom()) doc.addPage();
    };
    const rolesText = (roles = []) => roles.map((role) => ROLE_LABELS[role] ?? role).join(', ');
    const textHeight = (text, size = BODY_SIZE, textWidth = width, font = 'body') => {
      doc.font(font).fontSize(size);
      return doc.heightOfString(plainText(text), { width: textWidth, lineGap: LINE_GAP });
    };
    const paragraph = (text, { size = BODY_SIZE, color = INK, strong = false, x = MARGIN, textWidth = width } = {}) => {
      const segments = parseInline(text);
      doc.x = x;
      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        const value = segment.type === 'keys' ? segment.keys.join('+') : segment.value;
        const emphasized = strong || segment.type === 'ui';
        doc.font(segment.type === 'code' ? 'italic' : 'body')
          .fontSize(size)
          .fillColor(segment.type === 'keys' ? LINK : color)
          .strokeColor(color)
          .lineWidth(0.18)
          .text(value, {
            width: textWidth,
            lineGap: LINE_GAP,
            continued: index < segments.length - 1,
            // A light stroke gives interface names emphasis while embedding the
            // existing regular font rather than relying on a viewer's fonts.
            stroke: emphasized,
            fill: true,
          });
      }
      doc.x = MARGIN;
    };
    const sectionTitle = (section, numbers) => `${numbers[section.id] ? `${numbers[section.id]}. ` : ''}${section.title}`;
    const heading = (title, { size = 18, destination, roles, spaceAfter = 10 } = {}) => {
      const height = textHeight(title, size, width, 'heading');
      ensureSpace(height + spaceAfter + 45);
      doc.font('heading').fontSize(size).fillColor(INK).text(title, MARGIN, doc.y, {
        width,
        lineGap: LINE_GAP,
        destination,
      });
      if (roles?.length) paragraph(rolesText(roles), { size: 9, color: MUTED });
      doc.y += spaceAfter;
    };
    const drawFigure = (id) => {
      const svg = renderToStaticMarkup(createElement(Figure, { id }));
      if (!svg) throw new Error(`Manual figure not found: ${id}`);
      const figureWidth = 264;
      const figureHeight = 128;
      ensureSpace(figureHeight + 16);
      const y = doc.y + 5;
      doc.save().roundedRect(MARGIN, y, figureWidth, figureHeight, 7).fillAndStroke('#fbf8f3', '#ddd5c8').restore();
      SVGtoPDF(doc, svg, MARGIN, y, {
        width: figureWidth,
        height: figureHeight,
        assumePt: true,
        fontCallback(_family, bold, italic, options) {
          options.fauxBold = bold;
          return italic ? 'italic' : 'body';
        },
        warningCallback(message) {
          throw new Error(`Cannot render manual figure ${id}: ${message}`);
        },
        // Figures are self-contained SVG. Do not read URLs or arbitrary images.
        imageCallback() { throw new Error(`External image in manual figure ${id}`); },
        documentCallback() { throw new Error(`External SVG in manual figure ${id}`); },
      });
      doc.x = MARGIN;
      doc.y = y + figureHeight + 9;
    };
    const numbers = sectionNumbers();
    const toc = [];
    const tocPosition = [];
    const locations = new Map();
    const remember = (id) => locations.set(id, doc.bufferedPageRange().count);

    // Reserve contents pages before laying out chapters, then fill page numbers
    // and internal links after the actual pagination is known.
    heading('Kennisbaas manual', { size: 30 });
    paragraph(`Complete help and release history through ${CURRENT_VERSION}.`, { size: 12, color: MUTED });
    doc.y += 10;
    paragraph('Shortcut notation: Mod means Command on macOS and Ctrl on Windows or Linux. Alt means Option on macOS. Key combinations are written with + between the keys.', { size: 10, color: MUTED });
    doc.y += 18;
    heading('Contents', { size: 19 });
    doc.outline.addItem('Contents');
    for (const tab of MANUAL_TABS) {
      toc.push({ id: `tab-${tab.id}`, title: tab.label, level: 0 });
      for (const section of tab.sections) {
        toc.push({ id: `section-${section.id}`, title: sectionTitle(section, numbers), level: 1 });
      }
    }
    toc.push({ id: 'releases', title: 'Releases', level: 0 });
    for (const release of RELEASES) {
      toc.push({ id: `release-${release.version}`, title: `${release.version} · ${formatReleaseDate(release.date)} · ${release.title}`, level: 1 });
    }
    for (const item of toc) {
      const inset = item.level * 14;
      const size = item.level ? 9.5 : 11;
      const height = textHeight(item.title, size, width - inset - 38) + (item.level ? 3 : 9);
      if (doc.y + height > pageBottom()) {
        doc.addPage();
        heading('Contents, continued', { size: 19 });
      }
      tocPosition.push({ ...item, page: doc.bufferedPageRange().count - 1, y: doc.y, height, inset, size });
      doc.y += height;
    }

    for (const tab of MANUAL_TABS) {
      doc.addPage();
      remember(`tab-${tab.id}`);
      heading(tab.label, { size: 26, destination: `tab-${tab.id}`, spaceAfter: 18 });
      const tabOutline = doc.outline.addItem(tab.label, { expanded: false });
      for (const section of tab.sections) {
        // Keep an ordinary first row, including its figure, with its heading.
        const firstRow = section.rows[0];
        const firstRowHeight = firstRow
          ? textHeight(firstRow.term) + textHeight(firstRow.body) + (firstRow.roles?.length ? 16 : 0) + (firstRow.figure ? 149 : 0) + 24
          : 0;
        const sectionHeight = textHeight(sectionTitle(section, numbers), 18, width, 'heading') + (section.roles?.length ? 16 : 0);
        ensureSpace(Math.min(sectionHeight + firstRowHeight + 30, pageBottom() - MARGIN));
        remember(`section-${section.id}`);
        heading(sectionTitle(section, numbers), { destination: `section-${section.id}`, roles: section.roles });
        tabOutline.addItem(sectionTitle(section, numbers));
        for (const row of section.rows) {
          const termHeight = textHeight(row.term);
          const bodyHeight = textHeight(row.body);
          const roleHeight = row.roles?.length ? 16 : 0;
          const figureHeight = row.figure ? 149 : 0;
          // Ordinary rows stay together. An unusually long future row may flow
          // across pages instead of shrinking or clipping its text.
          const height = termHeight + bodyHeight + roleHeight + figureHeight + 24;
          ensureSpace(Math.min(height, pageBottom() - MARGIN));
          paragraph(row.term, { strong: true });
          if (row.roles?.length) paragraph(rolesText(row.roles), { size: 9, color: MUTED });
          doc.y += 3;
          paragraph(row.body);
          if (row.figure) drawFigure(row.figure);
          doc.y += 10;
          if (doc.y + 9 < pageBottom()) {
            doc.save().moveTo(MARGIN, doc.y).lineTo(MARGIN + width, doc.y).lineWidth(0.5).stroke(RULE).restore();
          }
          doc.y += 9;
        }
        doc.y += 8;
      }
    }

    doc.addPage();
    remember('releases');
    heading('Releases', { size: 26, destination: 'releases', spaceAfter: 18 });
    const releasesOutline = doc.outline.addItem('Releases', { expanded: false });
    for (const release of RELEASES) {
      const title = `${release.version} · ${formatReleaseDate(release.date)} · ${release.title}`;
      ensureSpace(textHeight(title, 16, width, 'heading') + 65);
      remember(`release-${release.version}`);
      heading(title, { size: 16, destination: `release-${release.version}` });
      releasesOutline.addItem(`${release.version} · ${release.title}`);
      for (const change of release.changes) {
        const height = textHeight(change, BODY_SIZE, width - 14) + 6;
        ensureSpace(Math.min(height, pageBottom() - MARGIN));
        const y = doc.y;
        doc.save().circle(MARGIN + 3, y + 7, 1.6).fill('#a8a29e').restore();
        paragraph(change, { x: MARGIN + 14, textWidth: width - 14 });
        doc.y += 6;
      }
      doc.y += 13;
    }

    const pageCount = doc.bufferedPageRange().count;
    for (const item of tocPosition) {
      doc.switchToPage(item.page);
      doc.font('body').fontSize(item.size).fillColor(LINK).text(item.title, MARGIN + item.inset, item.y, {
        width: width - item.inset - 38,
        lineGap: LINE_GAP,
        goTo: item.id,
      });
      doc.text(String(locations.get(item.id)), MARGIN + width - 28, item.y, {
        width: 28,
        align: 'right',
        goTo: item.id,
      });
    }
    for (let page = 0; page < pageCount; page += 1) {
      doc.switchToPage(page);
      const y = doc.page.height - 35;
      doc.save().moveTo(MARGIN, y - 8).lineTo(MARGIN + width, y - 8).lineWidth(0.5).stroke(RULE).restore();
      doc.font('body').fontSize(8).fillColor(MUTED).text('Kennisbaas manual', MARGIN, y, {
        lineBreak: false,
      });
      const pageLabel = `${page + 1} / ${pageCount}`;
      doc.text(pageLabel, MARGIN + width - doc.widthOfString(pageLabel), y, { lineBreak: false });
    }
    doc.end();
  } catch (error) {
    doc.destroy(error);
    throw error;
  }
  return output;
}

/** Serve on demand in dev, and emit the same unauthenticated static asset on build. */
export function helpPdfPlugin() {
  let root;
  return {
    name: 'kennisbaas-help-pdf',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== HELP_PDF_PATH) return next();
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.writeHead(405, { Allow: 'GET, HEAD' });
          response.end();
          return;
        }
        // Generate from source on every download; no module, browser or disk
        // cache can keep an edited manual or figure out of the dev PDF.
        generateHelpPdf({ root }).then((pdf) => {
          response.writeHead(200, {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="kennisbaas-manual.pdf"',
            'Content-Length': pdf.length,
            'Cache-Control': 'no-store',
          });
          response.end(request.method === 'HEAD' ? undefined : pdf);
        }, next);
      });
    },
    async generateBundle() {
      const pdf = await generateHelpPdf({ root, onSourceFiles: (files) => files.forEach((file) => this.addWatchFile(file)) });
      this.emitFile({ type: 'asset', fileName: HELP_PDF_PATH.slice(1), source: pdf });
    },
  };
}
