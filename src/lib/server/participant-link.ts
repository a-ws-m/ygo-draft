/**
 * Merge an anonymous draft seat into its permanent account.
 *
 * IDs are treated as opaque strings; the order is preserved and a duplicate seat
 * for the destination is a collision the linker must refuse, never silently
 * rewrite into two seats for one person.
 */
export function relinkParticipants(
	participants: readonly string[],
	from: string,
	to: string
): string[] | null {
	const at = participants.indexOf(from);
	if (at === -1) return [...participants];
	if (participants.includes(to)) return null;
	return [...new Set(participants.map((id) => (id === from ? to : id)))];
}
