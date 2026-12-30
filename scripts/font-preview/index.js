'use strict';

const { readFile } = require('node:fs/promises');

// Only the scanner's own face metadata reaches the renderer. Generate paths
// rather than embedding local font bytes or interpolating query text in SVG.
module.exports = async function renderPreview(file, face, points) {
	const fontkit = require('fontkit');
	const source = fontkit.create(await readFile(file));
	const font = source.fonts
		? source.fonts.find(f => f.postscriptName === face.postscript)
		: source;
	if (!font) return null;
	const run = font.layout(face.family);
	const scale = points * 96 / (72 * font.unitsPerEm);
	let x = 0;
	let y = 0;
	const paths = run.glyphs.map((glyph, i) => {
		const pos = run.positions[i];
		const transform = `translate(${x + pos.xOffset} ${y + pos.yOffset})`;
		x += pos.xAdvance;
		y += pos.yAdvance;
		return `<path transform="${transform}" d="${glyph.path.toSVG()}"/>`;
	});
	const left = Math.min(0, run.bbox.minX);
	const top = Math.max(font.ascent, run.bbox.maxY);
	const width = Math.max(x, run.bbox.maxX) - left;
	const height = top - Math.min(font.descent, run.bbox.minY);
	if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return null;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="${left} ${-top} ${width} ${height}"><g transform="scale(1 -1)">${paths.join('')}</g></svg>`;
};
