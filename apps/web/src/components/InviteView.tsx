import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { Layer } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import {
  INVITE_SYNC_NOTICE,
  invitePlaceholder,
  roleLabel,
} from '../utils/layers';
import { webViewStyle } from '../utils/webStyle';
import { SectionLabel } from './SheetKit';

/**
 * Invite screen for a shared calendar. There is no network and no fake send: the roster is saved
 * locally and the invite link stays a disabled placeholder until Hoshizora sync is live.
 */
export function InviteView({ layer }: { layer: Layer }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const people = (layer.sharing?.members ?? []).filter((m) => m.role !== 'owner');

  return (
    <View style={styles.root} testID="invite-view">
      <View
        accessibilityRole="alert"
        style={[styles.notice, { backgroundColor: tokens.goldSoft, borderColor: tokens.gold }]}
      >
        <Text style={[styles.noticeIcon, { color: tokens.goldText }]}>✦</Text>
        <Text
          testID="invite-sync-notice"
          style={[styles.noticeText, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}
        >
          {INVITE_SYNC_NOTICE}
        </Text>
      </View>

      <View style={styles.group}>
        <SectionLabel>Invite link</SectionLabel>
        <TextInput
          testID="invite-link"
          accessibilityLabel="Invite link (available once sync is live)"
          value={invitePlaceholder(layer)}
          editable={false}
          style={[
            styles.input,
            webViewStyle({ cursor: 'not-allowed' }),
            {
              fontFamily: typography.uiFont,
              color: tokens.textTertiary,
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
            },
          ]}
        />
        <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
          Placeholder only. No link is created and nothing is sent.
        </Text>
      </View>

      <View style={styles.group}>
        <SectionLabel>Saved invitees</SectionLabel>
        {people.length === 0 ? (
          <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
            No one added yet. Use Edit people to add friends to {layer.name}.
          </Text>
        ) : (
          people.map((m) => (
            <View
              key={m.memberId}
              style={[styles.person, { backgroundColor: tokens.glass, borderColor: tokens.border }]}
            >
              <View style={styles.personText}>
                <Text style={[styles.personName, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                  {m.displayName}
                </Text>
                <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
                  {m.handle ? `${m.handle} · ` : ''}
                  {roleLabel(m.role)}
                </Text>
              </View>
              <View style={[styles.pending, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
                <Text style={[styles.pendingText, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
                  Saved · not sent
                </Text>
              </View>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 18 },
  notice: {
    flexDirection: 'row',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    alignItems: 'flex-start',
  },
  noticeIcon: { fontSize: 14 },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  group: { gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    minHeight: 40,
  },
  hint: { fontSize: 12.5, lineHeight: 18 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 10,
  },
  personText: { flex: 1, minWidth: 0, gap: 2 },
  personName: { fontSize: 14, fontWeight: '600' },
  pending: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  pendingText: { fontSize: 11, fontWeight: '600' },
});
