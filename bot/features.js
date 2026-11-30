'use strict';
// ============================================================
//  Feature catalogue shared by the bot and the portal.
//  Keys are the same ones written by the WhatsApp plugins, so
//  the website and the bot always agree on the stored value.
// ============================================================

// Stored per bot number as `${botNumber}:${key}`
const SESSION_TOGGLES = [
  { key: 'privateMode', label: 'Self mode',        def: false, group: 'Access',   info: 'Only the owner can use commands.' },
  { key: 'onlyGroup',   label: 'Groups only',      def: false, group: 'Access',   info: 'Ignore commands outside groups.' },
  { key: 'onlyPC',      label: 'Private only',     def: false, group: 'Access',   info: 'Ignore commands in groups.' },
  { key: 'autoTyping',  label: 'Auto typing',      def: false, group: 'Presence', info: 'Show a typing indicator before replies.' },
  { key: 'autoRecord',  label: 'Auto record',      def: false, group: 'Presence', info: 'Show a recording indicator in chats.' },
  { key: 'autoRead',    label: 'Auto read',        def: false, group: 'Presence', info: 'Mark incoming messages as read.' },
  { key: 'autoBio',     label: 'Auto bio',         def: false, group: 'Profile',  info: 'Keep the profile status updated with uptime.' },
  { key: 'statusView',  label: 'Status view',      def: true,  group: 'Presence', info: 'Automatically view contacts’ statuses.' },
  { key: 'antiviewonce', label: 'Anti view-once',  def: true,  group: 'Media',    info: 'Re-send every view-once message to your inbox.' },
  { key: 'antiDelete',  label: 'Anti delete',      def: true,  group: 'Media',    info: 'Keep a copy of messages that get deleted.' },
];

// Stored globally as `${feature}_${groupJid}` — the WhatsApp plugins read exactly these keys.
const GROUP_FEATURES = {
  welcome:     { label: 'Welcome',     type: 'bool', info: 'Greet members who join the group.' },
  goodbye:     { label: 'Goodbye',     type: 'bool', info: 'Say goodbye when a member leaves.' },
  antilink:    { label: 'Antilink',    type: 'mode', modes: ['delete', 'warn', 'kick'], info: 'Remove links (http, www, wa.me, t.me) sent by members.' },
  antilinkgc:  { label: 'Antilink GC', type: 'bool', info: 'Delete WhatsApp group invite links.' },
  antipromote: { label: 'Antipromote', type: 'mode', modes: ['revert', 'kick'], info: 'Revert unauthorized promotions.' },
  antidemote:  { label: 'Antidemote',  type: 'mode', modes: ['revert', 'kick'], info: 'Revert unauthorized demotions.' },
  antitag:     { label: 'Antitag',     type: 'mode', modes: ['delete', 'kick'], info: 'Block mass mentions (tag-all spam) by members.' },
  antisticker: { label: 'Anti sticker', type: 'mode', modes: ['delete', 'kick'], info: 'Delete or kick members who send stickers.' },
  antimention: { label: 'Anti mention', type: 'mode', modes: ['delete', 'kick'], info: 'React when a member mentions this group in a status.' },
  antibadword: { label: 'Anti bad word', type: 'mode', modes: ['delete', 'warn', 'kick'], info: 'Filter a custom word list (manage words below).' },
};

// Text settings that are not simple toggles (portal renders an input).
const GROUP_TEXTS = {
  memberTag: { label: 'Member tag', info: 'Suffix appended after @mentions, e.g. “🔥”. Empty = none.', max: 24 },
};

// System modules that run without a toggle (reported on the Functions page).
const SYSTEM_MODULES = [
  { key: 'antidelete',   label: 'Anti-delete',      info: 'Restores messages deleted by other members.', scope: 'Session' },
  { key: 'antiviewonce', label: 'Anti view-once',   info: 'Re-sends view-once media to your inbox.',     scope: 'Session' },
  { key: 'autostatus',   label: 'Auto status view', info: 'Views new statuses as they arrive.',           scope: 'Session' },
  { key: 'presence',     label: 'Auto presence',    info: 'Online, typing and recording behaviour.',      scope: 'Session' },
  { key: 'groupGuard',   label: 'Group guard',      info: 'Antilink, antitag, antisticker, antimention, antibadword, antipromote, antidemote.', scope: 'Groups' },
  { key: 'activity',     label: 'Activity tracker', info: 'Counts group messages for listactive / listinactive.', scope: 'Groups' },
  { key: 'pluginReload', label: 'Live plugins',     info: 'Hot-reloads plugin files without a restart.',  scope: 'Server' },
];

const CATEGORY_ORDER = [
  'Utility', 'Tools', 'AI', 'Downloader', 'Music', 'Media', 'Group', 'Admin', 'Owner',
  'Settings', 'Fun', 'Sports', 'Search', 'News', 'Info', 'Other',
];

const CATEGORY_INFO = {
  Utility:    'Status, profile, runtime and everyday helpers.',
  Tools:      'Converters, lookups and web utilities.',
  AI:         'AI assistants — Claude, Gemini, DeepSeek and more.',
  Downloader: 'Music, video, APK and social media downloaders.',
  Music:      'Track search, Spotify and audio helpers.',
  Media:      'Stickers, images and audio conversion.',
  Group:      'Group administration, tagging and moderation.',
  Admin:      'Administrative tools for the bot.',
  Owner:      'Owner-only commands.',
  Settings:   'Prefix, fonts, plugins and bot preferences.',
  Fun:        'Reactions, games and text effects.',
  Sports:     'Live scores and fixtures.',
  Search:     'Search engines and lookups.',
  News:       'News headlines and feeds.',
  Info:       'Bot information and diagnostics.',
  Other:      'Everything else.',
};

module.exports = { SESSION_TOGGLES, GROUP_FEATURES, GROUP_TEXTS, SYSTEM_MODULES, CATEGORY_ORDER, CATEGORY_INFO };
