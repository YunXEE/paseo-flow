/** The sidebar's row metrics. They follow Paseo's own rows and the theme's accent; the device no longer overrides them. */
export type SidebarStyle = { fontSize: number; padding: number; radius: number; accent: string | null };
export const defaultSidebarStyle: SidebarStyle = { fontSize: 14, padding: 4, radius: 8, accent: null };
