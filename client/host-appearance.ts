// Paseo's public useHosts() gives each host only its label and status, so a host badge
// shows the label beside the default host icon in the muted text color.
export type HostBadge = { label: string };
/** A host's label, or its ID while this client doesn't know the host. */
export const hostLabel = (hosts: readonly { serverId: string; label: string }[], id: string) => hosts.find(host => host.serverId === id)?.label || id;
