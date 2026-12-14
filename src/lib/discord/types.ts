/**
 * Minimal Discord interaction wire types — only the fields this bot reads or
 * writes. The type/flag numbers are the confirmed values from the Discord docs
 * (see the frozen contract), not guesses.
 */

/** `interaction.type`. */
export const InteractionType = {
	PING: 1,
	APPLICATION_COMMAND: 2,
	MESSAGE_COMPONENT: 3,
	AUTOCOMPLETE: 4,
	MODAL_SUBMIT: 5
} as const;

/** `response.type` — the interaction callback. */
export const InteractionResponseType = {
	PONG: 1,
	CHANNEL_MESSAGE_WITH_SOURCE: 4,
	DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE: 5,
	DEFERRED_UPDATE_MESSAGE: 6,
	UPDATE_MESSAGE: 7,
	APPLICATION_COMMAND_AUTOCOMPLETE: 8
} as const;

/** `data.flags` bits the bot uses. */
export const MessageFlags = {
	EPHEMERAL: 64,
	IS_COMPONENTS_V2: 32768
} as const;

/** `component.type`. */
export const ComponentType = {
	ACTION_ROW: 1,
	BUTTON: 2,
	STRING_SELECT: 3,
	TEXT_DISPLAY: 10,
	THUMBNAIL: 11,
	MEDIA_GALLERY: 12,
	SEPARATOR: 14,
	CONTAINER: 17
} as const;

/** `component.style` for buttons. */
export const ButtonStyle = {
	PRIMARY: 1,
	SECONDARY: 2,
	SUCCESS: 3,
	DANGER: 4,
	LINK: 5
} as const;

/** `option.type` for slash-command options. */
export const ApplicationCommandOptionType = {
	SUB_COMMAND: 1,
	SUB_COMMAND_GROUP: 2,
	STRING: 3,
	INTEGER: 4,
	BOOLEAN: 5,
	USER: 6,
	CHANNEL: 7,
	ROLE: 8,
	MENTIONABLE: 9,
	NUMBER: 10,
	ATTACHMENT: 11
} as const;

export interface DiscordUser {
	id: string;
	username: string;
}

export interface DiscordMember {
	user: DiscordUser;
	nick?: string | null;
}

export interface DiscordCommandOption {
	name: string;
	type: number;
	value?: string | number | boolean;
	options?: DiscordCommandOption[];
	/** Set on the option the user is currently typing (autocomplete interactions). */
	focused?: boolean;
}

/** `interaction.data` — command payload or component payload. */
export interface InteractionData {
	name?: string;
	custom_id?: string;
	component_type?: number;
	values?: string[];
	options?: DiscordCommandOption[];
}

export interface DiscordInteraction {
	id: string;
	application_id: string;
	type: number;
	data?: InteractionData;
	guild_id?: string;
	channel_id?: string;
	/** Present in guilds. */
	member?: DiscordMember;
	/** Present in DMs (and on any interaction where `member` is absent). */
	user?: DiscordUser;
	/** Where the interaction happened: 0 = guild, 1 = bot DM, 2 = group DM. */
	context?: number;
	token: string;
}

export interface DiscordEmbed {
	title?: string;
	description?: string;
	url?: string;
	color?: number;
	image?: { url: string };
	thumbnail?: { url: string };
	footer?: { text: string };
	fields?: { name: string; value: string; inline?: boolean }[];
}

export interface DiscordButton {
	type: typeof ComponentType.BUTTON;
	style: number;
	label?: string;
	emoji?: { name: string; id?: string };
	custom_id?: string;
	url?: string;
	disabled?: boolean;
}

export interface DiscordSelectOption {
	label: string;
	value: string;
	description?: string;
	default?: boolean;
}

export interface DiscordStringSelect {
	type: typeof ComponentType.STRING_SELECT;
	custom_id: string;
	options: DiscordSelectOption[];
	placeholder?: string;
	disabled?: boolean;
}

/** Top-level legacy components (what the bot sends) are action rows. */
export interface DiscordActionRow {
	type: typeof ComponentType.ACTION_ROW;
	components: (DiscordButton | DiscordStringSelect)[];
}

/**
 * components v2 (message flag `IS_COMPONENTS_V2`) top-level components. A v2
 * message carries no `content`/`embeds` — all text and media live in these.
 */
export interface DiscordTextDisplay {
	type: typeof ComponentType.TEXT_DISPLAY;
	content: string;
}

export interface DiscordMediaGalleryItem {
	media: { url: string };
	/** Shown under the image; the pack gallery uses the card name. */
	description?: string;
	spoiler?: boolean;
}

export interface DiscordMediaGallery {
	type: typeof ComponentType.MEDIA_GALLERY;
	/** Discord caps a gallery at 10 items. */
	items: DiscordMediaGalleryItem[];
}

export type DiscordMessageComponent = DiscordActionRow | DiscordTextDisplay | DiscordMediaGallery;

/** Body of a message returned by a callback, `PATCH …/@original` or a followup. */
export interface InteractionCallbackData {
	content?: string;
	embeds?: DiscordEmbed[];
	components?: DiscordMessageComponent[];
	flags?: number;
}

export interface InteractionResponse {
	type: number;
	data?: InteractionCallbackData;
}
