/**
 * Feather icon path data (MIT), inlined so the UI renders real `<svg>` markup
 * instead of `{@html feather.icons[...].toSvg(...)}`. Generated from
 * feather-icons@4.29 — see https://github.com/feathericons/feather.
 *
 * `image-off` has no feather glyph; it reuses the `image` glyph as the app's
 * "no image" placeholder (the previous `feather.icons['image-off']` was
 * undefined and crashed when rendered).
 */
export type IconPrimitive =
	| { tag: 'path'; d: string }
	| { tag: 'line'; x1: string; y1: string; x2: string; y2: string }
	| { tag: 'circle'; cx: string; cy: string; r: string }
	| { tag: 'polyline'; points: string }
	| { tag: 'polygon'; points: string }
	| { tag: 'rect'; x: string; y: string; width: string; height: string; rx?: string; ry?: string };

const ICON_DATA = {
	'alert-circle': [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'line', x1: '12', y1: '8', x2: '12', y2: '12' },
		{ tag: 'line', x1: '12', y1: '16', x2: '12.01', y2: '16' }
	],
	'alert-triangle': [
		{
			tag: 'path',
			d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z'
		},
		{ tag: 'line', x1: '12', y1: '9', x2: '12', y2: '13' },
		{ tag: 'line', x1: '12', y1: '17', x2: '12.01', y2: '17' }
	],
	'arrow-down': [
		{ tag: 'line', x1: '12', y1: '5', x2: '12', y2: '19' },
		{ tag: 'polyline', points: '19 12 12 19 5 12' }
	],
	'arrow-right': [
		{ tag: 'line', x1: '5', y1: '12', x2: '19', y2: '12' },
		{ tag: 'polyline', points: '12 5 19 12 12 19' }
	],
	check: [{ tag: 'polyline', points: '20 6 9 17 4 12' }],
	'check-circle': [
		{ tag: 'path', d: 'M22 11.08V12a10 10 0 1 1-5.93-9.14' },
		{ tag: 'polyline', points: '22 4 12 14.01 9 11.01' }
	],
	clipboard: [
		{ tag: 'path', d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' },
		{ tag: 'rect', x: '8', y: '2', width: '8', height: '4', rx: '1', ry: '1' }
	],
	clock: [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'polyline', points: '12 6 12 12 16 14' }
	],
	coffee: [
		{ tag: 'path', d: 'M18 8h1a4 4 0 0 1 0 8h-1' },
		{ tag: 'path', d: 'M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z' },
		{ tag: 'line', x1: '6', y1: '1', x2: '6', y2: '4' },
		{ tag: 'line', x1: '10', y1: '1', x2: '10', y2: '4' },
		{ tag: 'line', x1: '14', y1: '1', x2: '14', y2: '4' }
	],
	crosshair: [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'line', x1: '22', y1: '12', x2: '18', y2: '12' },
		{ tag: 'line', x1: '6', y1: '12', x2: '2', y2: '12' },
		{ tag: 'line', x1: '12', y1: '6', x2: '12', y2: '2' },
		{ tag: 'line', x1: '12', y1: '22', x2: '12', y2: '18' }
	],
	download: [
		{ tag: 'path', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' },
		{ tag: 'polyline', points: '7 10 12 15 17 10' },
		{ tag: 'line', x1: '12', y1: '15', x2: '12', y2: '3' }
	],
	droplet: [{ tag: 'path', d: 'M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z' }],
	frown: [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'path', d: 'M16 16s-1.5-2-4-2-4 2-4 2' },
		{ tag: 'line', x1: '9', y1: '9', x2: '9.01', y2: '9' },
		{ tag: 'line', x1: '15', y1: '9', x2: '15.01', y2: '9' }
	],
	github: [
		{
			tag: 'path',
			d: 'M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22'
		}
	],
	grid: [
		{ tag: 'rect', x: '3', y: '3', width: '7', height: '7' },
		{ tag: 'rect', x: '14', y: '3', width: '7', height: '7' },
		{ tag: 'rect', x: '14', y: '14', width: '7', height: '7' },
		{ tag: 'rect', x: '3', y: '14', width: '7', height: '7' }
	],
	'help-circle': [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'path', d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' },
		{ tag: 'line', x1: '12', y1: '17', x2: '12.01', y2: '17' }
	],
	home: [
		{ tag: 'path', d: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
		{ tag: 'polyline', points: '9 22 9 12 15 12 15 22' }
	],
	'image-off': [
		{ tag: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2', ry: '2' },
		{ tag: 'circle', cx: '8.5', cy: '8.5', r: '1.5' },
		{ tag: 'polyline', points: '21 15 16 10 5 21' }
	],
	info: [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'line', x1: '12', y1: '16', x2: '12', y2: '12' },
		{ tag: 'line', x1: '12', y1: '8', x2: '12.01', y2: '8' }
	],
	list: [
		{ tag: 'line', x1: '8', y1: '6', x2: '21', y2: '6' },
		{ tag: 'line', x1: '8', y1: '12', x2: '21', y2: '12' },
		{ tag: 'line', x1: '8', y1: '18', x2: '21', y2: '18' },
		{ tag: 'line', x1: '3', y1: '6', x2: '3.01', y2: '6' },
		{ tag: 'line', x1: '3', y1: '12', x2: '3.01', y2: '12' },
		{ tag: 'line', x1: '3', y1: '18', x2: '3.01', y2: '18' }
	],
	loader: [
		{ tag: 'line', x1: '12', y1: '2', x2: '12', y2: '6' },
		{ tag: 'line', x1: '12', y1: '18', x2: '12', y2: '22' },
		{ tag: 'line', x1: '4.93', y1: '4.93', x2: '7.76', y2: '7.76' },
		{ tag: 'line', x1: '16.24', y1: '16.24', x2: '19.07', y2: '19.07' },
		{ tag: 'line', x1: '2', y1: '12', x2: '6', y2: '12' },
		{ tag: 'line', x1: '18', y1: '12', x2: '22', y2: '12' },
		{ tag: 'line', x1: '4.93', y1: '19.07', x2: '7.76', y2: '16.24' },
		{ tag: 'line', x1: '16.24', y1: '7.76', x2: '19.07', y2: '4.93' }
	],
	'log-out': [
		{ tag: 'path', d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' },
		{ tag: 'polyline', points: '16 17 21 12 16 7' },
		{ tag: 'line', x1: '21', y1: '12', x2: '9', y2: '12' }
	],
	menu: [
		{ tag: 'line', x1: '3', y1: '12', x2: '21', y2: '12' },
		{ tag: 'line', x1: '3', y1: '6', x2: '21', y2: '6' },
		{ tag: 'line', x1: '3', y1: '18', x2: '21', y2: '18' }
	],
	moon: [{ tag: 'path', d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }],
	package: [
		{ tag: 'line', x1: '16.5', y1: '9.4', x2: '7.5', y2: '4.21' },
		{
			tag: 'path',
			d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z'
		},
		{ tag: 'polyline', points: '3.27 6.96 12 12.01 20.73 6.96' },
		{ tag: 'line', x1: '12', y1: '22.08', x2: '12', y2: '12' }
	],
	'pie-chart': [
		{ tag: 'path', d: 'M21.21 15.89A10 10 0 1 1 8 2.83' },
		{ tag: 'path', d: 'M22 12A10 10 0 0 0 12 2v10z' }
	],
	'play-circle': [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'polygon', points: '10 8 16 12 10 16 10 8' }
	],
	search: [
		{ tag: 'circle', cx: '11', cy: '11', r: '8' },
		{ tag: 'line', x1: '21', y1: '21', x2: '16.65', y2: '16.65' }
	],
	shield: [{ tag: 'path', d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }],
	square: [{ tag: 'rect', x: '3', y: '3', width: '18', height: '18', rx: '2', ry: '2' }],
	star: [
		{
			tag: 'polygon',
			points:
				'12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2'
		}
	],
	sun: [
		{ tag: 'circle', cx: '12', cy: '12', r: '5' },
		{ tag: 'line', x1: '12', y1: '1', x2: '12', y2: '3' },
		{ tag: 'line', x1: '12', y1: '21', x2: '12', y2: '23' },
		{ tag: 'line', x1: '4.22', y1: '4.22', x2: '5.64', y2: '5.64' },
		{ tag: 'line', x1: '18.36', y1: '18.36', x2: '19.78', y2: '19.78' },
		{ tag: 'line', x1: '1', y1: '12', x2: '3', y2: '12' },
		{ tag: 'line', x1: '21', y1: '12', x2: '23', y2: '12' },
		{ tag: 'line', x1: '4.22', y1: '19.78', x2: '5.64', y2: '18.36' },
		{ tag: 'line', x1: '18.36', y1: '5.64', x2: '19.78', y2: '4.22' }
	],
	tag: [
		{
			tag: 'path',
			d: 'M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z'
		},
		{ tag: 'line', x1: '7', y1: '7', x2: '7.01', y2: '7' }
	],
	trash: [
		{ tag: 'polyline', points: '3 6 5 6 21 6' },
		{
			tag: 'path',
			d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
		}
	],
	user: [
		{ tag: 'path', d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' },
		{ tag: 'circle', cx: '12', cy: '7', r: '4' }
	],
	users: [
		{ tag: 'path', d: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2' },
		{ tag: 'circle', cx: '9', cy: '7', r: '4' },
		{ tag: 'path', d: 'M23 21v-2a4 4 0 0 0-3-3.87' },
		{ tag: 'path', d: 'M16 3.13a4 4 0 0 1 0 7.75' }
	],
	x: [
		{ tag: 'line', x1: '18', y1: '6', x2: '6', y2: '18' },
		{ tag: 'line', x1: '6', y1: '6', x2: '18', y2: '18' }
	],
	'x-circle': [
		{ tag: 'circle', cx: '12', cy: '12', r: '10' },
		{ tag: 'line', x1: '15', y1: '9', x2: '9', y2: '15' },
		{ tag: 'line', x1: '9', y1: '9', x2: '15', y2: '15' }
	],
	zap: [{ tag: 'polygon', points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' }]
} satisfies Record<string, IconPrimitive[]>;

// Re-export through the declared union so consumers see `IconPrimitive` (with
// optional rect rx/ry) rather than the inferred literal-object union.
export const ICONS: Record<keyof typeof ICON_DATA, IconPrimitive[]> = ICON_DATA;
export type IconName = keyof typeof ICON_DATA;
