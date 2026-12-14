/**
 * Copy for the public draft-method guides. Every mechanic below is grounded in
 * the app's own rules text (`src/lib/components/RulesModal.svelte` and
 * `DraftMethodsModal.svelte`) — nothing here invents a rule. The prose is only
 * expanded and grouped into headings a reader (and a crawler) can navigate.
 */

/** Fixed canonical origin — the site is also served on workers.dev. */
export const ORIGIN = 'https://ygo.moriarty-media.uk';

export type GuideBlock =
	| { kind: 'h2'; text: string }
	| { kind: 'p'; text: string }
	| { kind: 'ol'; items: string[] };

export interface Guide {
	slug: string;
	/** Short label used in navigation and the index. */
	name: string;
	/** One-line summary for the /guides index. */
	summary: string;
	/** Unique <title>. */
	title: string;
	/** <meta name="description">. */
	description: string;
	/** Lead paragraph rendered under the H1. */
	lead: string;
	blocks: GuideBlock[];
}

export const guides: Guide[] = [
	{
		slug: 'winston',
		name: 'Winston',
		summary: 'Two players take turns accepting or passing on face-down piles.',
		title: 'Winston Draft Rules — YGO Draft',
		description:
			'How the Winston draft works: two players take turns taking or passing on face-down piles. Setup, how a turn works, and strategy tips.',
		lead: 'Winston Draft is a two-player format where players take turns choosing from one of several piles of cards. Rather than passing packs around a table, both players work from the same three piles and the same deck, so every decision is visible to both sides.',
		blocks: [
			{ kind: 'h2', text: 'What it is' },
			{
				kind: 'p',
				text: 'A single shared deck is shuffled and split into three face-down piles, each starting with one card. On your turn you look at the piles in order and decide, one at a time, whether to take a pile or pass on it. Taking costs you nothing but ends your turn; passing builds the pile up and moves you along. The format is slower and more deliberate than a pass-the-pack draft, because the same small set of piles is in front of both players the whole time.'
			},
			{ kind: 'h2', text: 'Setup' },
			{
				kind: 'ol',
				items: [
					'Shuffle a single shared deck of cards.',
					'Create three face-down piles, with one card in each pile to start.'
				]
			},
			{ kind: 'h2', text: 'How a turn works' },
			{
				kind: 'ol',
				items: [
					'Look at the first pile.',
					'Decide whether to take all the cards in that pile or pass on it.',
					'If you take the pile, add all of its cards to your drafted deck, then replace the pile with a new card from the deck.',
					'If you pass, add one card from the top of the deck to that pile, then look at the next pile and repeat.',
					'If you pass on all three piles, take the top card of the deck instead.',
					'Play alternates between the two players until the deck is exhausted.'
				]
			},
			{ kind: 'h2', text: 'Strategy tips' },
			{
				kind: 'p',
				text: 'Balancing when to take a pile against when to pass is the whole game. Passing adds a card to a pile, which can make it worth taking on a later turn — but it also gives your opponent the chance to take valuable cards before you come back around. Watch how they treat each pile: a pile they keep passing on is usually one they do not want, and one they take quickly is usually one they did.'
			},
			{ kind: 'h2', text: 'When to use it' },
			{
				kind: 'p',
				text: 'Winston suits exactly two players who want a slower, more tactical draft. With two people and a shared set of piles, it rewards reading your opponent and managing risk rather than the raw picking speed of a pass-the-pack format.'
			}
		]
	},
	{
		slug: 'rochester',
		name: 'Rochester',
		summary: 'Open packs, take one card at a time, and pass to the next player.',
		title: 'Rochester Draft Rules — YGO Draft',
		description:
			'How the Rochester draft works: open packs, pick one card at a time, and pass the rest to the next player. Setup, the draft process, and strategy tips.',
		lead: 'Rochester Draft is a format where players open packs, pick one card at a time, and pass the remaining cards to the adjacent player. Because every pack is open for everyone to see, Rochester is the most open and information-rich way to draft.',
		blocks: [
			{ kind: 'h2', text: 'What it is' },
			{
				kind: 'p',
				text: 'Players sit in a circle or around a table, each with a number of sealed packs. Everyone opens a pack at once, and from then on each player takes a single card before passing the rest of their pack to the next player. Nothing is hidden: you can see exactly what is being taken and what is flowing around the table.'
			},
			{ kind: 'h2', text: 'Setup' },
			{
				kind: 'ol',
				items: [
					'Each player receives one full pack per round, all packs the same size.',
					'Set a target deck size; the number of rounds is that target divided by the pack size, rounded up.',
					'Players sit in a circle or around a table.'
				]
			},
			{ kind: 'h2', text: 'The draft process' },
			{
				kind: 'ol',
				items: [
					'All players open one full pack each at the same time.',
					'Each player selects one card from their open pack and sets it aside face-down.',
					'Once everyone has picked, each player passes their remaining pack to the adjacent player in the agreed direction.',
					'Players pick a card from the pack they just received and keep passing.',
					'When the round’s last pick is made, the unused cards left in every pack are discarded — the last pick of a round still offers several cards.',
					'Start the next round by opening a fresh full pack each, this time passing in the opposite direction.',
					'Repeat until every player has reached the target deck size; the picks are spread as evenly as possible over the rounds.'
				]
			},
			{ kind: 'h2', text: 'Optional fair Rochester order' },
			{
				kind: 'p',
				text: 'Select “Fair Rochester order” in draft setup to balance who sees each pack first. Everyone still picks one card at the same time. In each complete block of picks, every seat visits every pack once. For player counts and pack lengths in the schedule table, a precomputed order balances early and late visits to each pack.'
			},
			{
				kind: 'p',
				text: 'Your opening pack shifts each round, so the same seat does not always open the same pack. Packs stay full every round: drafting 40 cards from 15-card packs runs three rounds with pick depths of 14, 13 and 13, and 1, 2 and 2 unused cards are discarded from each pack in those rounds. Everyone stops once the target is reached, so the final picks leave cards behind rather than emptying the packs. For combinations outside the table, the rotation reverses after each complete block, and leaving the checkbox off keeps the usual adjacent-player rotation.'
			},
			{ kind: 'h2', text: 'Strategy tips' },
			{
				kind: 'p',
				text: 'Pay close attention to what you pass and what lands in front of you. The cards moving around the table tell you what the players on either side are pursuing, so you can avoid competing with them for the same card types and focus on what is being left for you. Because the packs are open, your best picks are often the ones your neighbours do not want.'
			},
			{ kind: 'h2', text: 'When to use it' },
			{
				kind: 'p',
				text: 'Rochester shines with a group around a table who want to see everything and play the table as much as the cards. It is a strong choice for cube drafts where every player enjoys the reading and negotiation of a fully open draft.'
			}
		]
	},
	{
		slug: 'grid',
		name: 'Grid',
		summary: 'Claim a full row or column from a 3×3 grid of cards.',
		title: 'Grid Draft Rules — YGO Draft',
		description:
			'How the Grid draft works: take a complete row or column from a square grid of cards. Setup, how a turn works, and strategy tips.',
		lead: 'Grid Draft lays a pool of cards out in a square grid — usually 3×3 — and players take turns claiming a full row or a full column. It is a compact, puzzle-like format: instead of picking single cards, you choose lines, and every line you take reshapes what is left for everyone else.',
		blocks: [
			{ kind: 'h2', text: 'What it is' },
			{
				kind: 'p',
				text: 'A shared pool is shuffled and arranged in a grid. On your turn you take either a whole row or a whole column of cards, adding all of them to your drafted deck. The spaces you emptied are then refilled with new cards from the pool, so the grid grows back as the draft goes on.'
			},
			{ kind: 'h2', text: 'Setup' },
			{
				kind: 'ol',
				items: [
					'Shuffle a shared pool of cards.',
					'Arrange the cards in a square grid, typically 3×3.'
				]
			},
			{ kind: 'h2', text: 'How a turn works' },
			{
				kind: 'ol',
				items: [
					'On your turn, choose either a complete row or a complete column of cards.',
					'Add every card in that row or column to your drafted deck.',
					'The empty spaces are filled with new cards from the pool.',
					'Play passes to the next player.',
					'The draft continues until each player has drafted their target deck size.'
				]
			},
			{ kind: 'h2', text: 'Strategy tips' },
			{
				kind: 'p',
				text: 'Think about the shape you leave behind, not just the cards you take. A row or column is rarely worth it for one strong card if it also hands your opponent an obvious line on their next turn. Before you commit, scan the other rows and columns to see what your pick would set up for the players after you, and prefer lines that take good cards without opening something better.'
			},
			{ kind: 'h2', text: 'When to use it' },
			{
				kind: 'p',
				text: 'Grid Draft suits smaller groups who want quick, tactical decisions with a spatial twist. Because a single pick claims several cards at once, it moves fast and keeps every player weighing whole lines rather than individual bombs.'
			}
		]
	},
	{
		slug: 'asynchronous',
		name: 'Asynchronous',
		summary: 'Open packs and pick at your own pace, no scheduling needed.',
		title: 'Asynchronous Draft Rules — YGO Draft',
		description:
			'How the asynchronous draft works: open packs and pick cards at your own pace, with no need to be online together. Setup, the pack process, and strategy tips.',
		lead: 'Asynchronous Draft lets players open packs and pick cards at their own pace, without needing to wait for other players to be online. Each player works through their own sequence of packs whenever it suits them, so the draft continues on the pool’s schedule rather than a shared clock.',
		blocks: [
			{ kind: 'h2', text: 'What it is' },
			{
				kind: 'p',
				text: 'A shared pool is shuffled and organised into packs, each holding a set number of cards chosen by the draft creator. Players then draft whenever they like, with no need to coordinate schedules: open a pack, take your picks, then move on to the next one. The format is built for groups who cannot all be in the same place at the same time.'
			},
			{ kind: 'h2', text: 'Setup' },
			{
				kind: 'ol',
				items: [
					'A shared pool of cards is shuffled and organised into packs.',
					'Each pack holds a set number of cards, chosen by the draft creator.',
					'Players can draft whenever they want, with no need to coordinate schedules.'
				]
			},
			{ kind: 'h2', text: 'The draft process' },
			{
				kind: 'ol',
				items: [
					'Open a pack and select the specified number of cards from it.',
					'Once you have made all of your picks from a pack, move on to the next pack.',
					'Continue until you have drafted your target deck size.',
					'Each player drafts independently from their own sequence of packs.'
				]
			},
			{ kind: 'h2', text: 'Card availability' },
			{
				kind: 'p',
				text: 'The number of times a card can appear is limited by how many copies the cube holds. Once a card has been picked by a player, it is no longer available to the others.'
			},
			{ kind: 'h2', text: 'Strategy tips' },
			{
				kind: 'p',
				text: 'Because you are drafting on your own, focus on building a cohesive deck rather than reacting to what others are taking. Choose cards that work well together and fill the gaps in your curve early — you cannot count on a card you passed coming back around, since nobody is passing packs back to you.'
			},
			{ kind: 'h2', text: 'When to use it' },
			{
				kind: 'p',
				text: 'Asynchronous Draft is built for groups who cannot find a common time to sit down together. It keeps a draft moving across days and time zones, and it also suits players who simply prefer to think through each pick without a timer.'
			}
		]
	}
];
