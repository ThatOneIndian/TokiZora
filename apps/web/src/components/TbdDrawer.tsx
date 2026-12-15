import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import type { CalendarItem } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { getNowInTimeZone } from '../utils/dates';
import {
  PLACES,
  bucketFor,
  isFolded,
  moveTargets,
  setFolded,
  type BucketKey,
  type ItemBucket,
} from '../utils/taskBuckets';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { shownTitle } from '../utils/shownTitle';

export interface TbdDrawerProps {
  items: CalendarItem[];
  onClose: () => void;
  onSelectItem: (item: CalendarItem) => void;
  onScheduleItem: (item: CalendarItem) => void;
  onToggleComplete: (item: CalendarItem) => void;
  onNewTbd: () => void;
  /** A new task, already in a week or a month when `bucket` is given. */
  onNewTask: (bucket?: ItemBucket | null) => void;
}

export function TbdDrawer({
  items,
  onClose,
  onSelectItem,
  onScheduleItem,
  onToggleComplete,
  onNewTbd,
  onNewTask,
}: TbdDrawerProps): React.ReactElement {
  const { tokens, typography } = useTheme();

  const engine = useEngine();
  const viewTz = engine.preferences.viewTz;
  const buckets = useAnswer({ method: 'taskBuckets', viewTz });
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [, redraw] = useState(0);

  const handleStopProp = (e: GestureResponderEvent, fn: () => void): void => {
    e.stopPropagation?.();
    fn();
  };

  const renderDrawerCard = (item: CalendarItem, section: BucketKey): React.ReactElement => {
    const isDraft = item.kind === 'tbdDraft';
    const doneChecks = item.checklist.filter((c) => c.done).length;
    const totalChecks = item.checklist.length;
    const totalBufferMin =
      item.buffers.prepMin + item.buffers.travelMin + item.buffers.recoveryMin;
    const accent = item.colorHex ?? (isDraft ? tokens.teal : tokens.gold);

    return (
      <div
        key={item.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-tokizora-item-id', item.id);
          e.dataTransfer.setData('text/plain', item.id);
        }}
        style={{
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          cursor: 'grab',
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Unscheduled ${isDraft ? 'TBD draft' : 'task'}: ${shownTitle(item)}`}
          onPress={() => onSelectItem(item)}
          style={({ pressed }) => [
            styles.card,
            glassBlurStyle(),
            webViewStyle({
              borderStyle: isDraft ? 'dashed' : 'solid',
              cursor: 'grab',
            }),
            {
              backgroundColor: tokens.glass,
              borderColor: isDraft ? tokens.borderHover : tokens.border,
              borderLeftColor: accent,
              opacity: item.isCompleted ? 0.6 : pressed ? 0.85 : 1,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              {!isDraft && (
                <Pressable
                  accessibilityRole="checkbox"
                  aria-checked={item.isCompleted}
                  onPress={(e) =>
                    handleStopProp(e, () => onToggleComplete(item))
                  }
                  style={[
                    styles.checkbox,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      borderColor: item.isCompleted
                        ? tokens.gold
                        : tokens.textTertiary,
                      backgroundColor: item.isCompleted
                        ? tokens.gold
                        : 'transparent',
                    },
                  ]}
                >
                  {item.isCompleted && (
                    <Text style={[styles.checkmark, { color: tokens.sky }]}>
                      ✓
                    </Text>
                  )}
                </Pressable>
              )}

              <View
                style={[
                  styles.kindBadge,
                  {
                    backgroundColor: isDraft
                      ? tokens.tealSoft
                      : tokens.goldSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.kindBadgeText,
                    {
                      fontFamily: typography.uiFont,
                      color: isDraft ? tokens.tealText : tokens.goldText,
                    },
                  ]}
                >
                  {isDraft ? 'TBD' : 'TASK'}
                </Text>
              </View>

              {totalBufferMin > 0 && (
                <Text
                  style={[
                    styles.bufferBadge,
                    typography.tabularNumsStyle,
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.tealText,
                    },
                  ]}
                >
                  +{totalBufferMin}m buf
                </Text>
              )}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Schedule ${shownTitle(item)}`}
              onPress={(e) => handleStopProp(e, () => onScheduleItem(item))}
              style={({ pressed }) => [
                styles.scheduleBtn,
                webViewStyle({ cursor: 'pointer' }),
                {
                  backgroundColor: tokens.goldSoft,
                  borderColor: tokens.borderHover,
                },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text
                style={[
                  styles.scheduleBtnText,
                  { fontFamily: typography.uiFont, color: tokens.goldText },
                ]}
              >
                Schedule
              </Text>
            </Pressable>
          </View>

          <Text
            numberOfLines={2}
            style={[
              styles.cardTitle,
              item.isCompleted && styles.completedTitle,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            {shownTitle(item)}
          </Text>

          {item.location.trim().length > 0 && (
            <Text
              numberOfLines={1}
              style={[
                styles.cardSub,
                webTextStyle({
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }),
                { fontFamily: typography.uiFont, color: tokens.textSecondary },
              ]}
            >
              {item.location}
            </Text>
          )}

          {totalChecks > 0 && (
            <View style={styles.checklistRow}>
              <Text
                style={[
                  styles.checklistLabel,
                  typography.tabularNumsStyle,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                Checklist {doneChecks}/{totalChecks}
              </Text>
            </View>
          )}

          <View style={styles.moveRow}>
            <Pressable
              testID={`move-to-${item.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Move ${shownTitle(item)} to…`}
              aria-expanded={menuFor === item.id}
              onPress={(e) => handleStopProp(e, () => setMenuFor(menuFor === item.id ? null : item.id))}
              hitSlop={8}
              style={[styles.moveBtn, webViewStyle({ cursor: 'pointer' })]}
            >
              <Text style={[styles.moveBtnText, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
                Move to…
              </Text>
            </Pressable>
            {menuFor === item.id
              ? moveTargets(section).map((place) => (
                  <Pressable
                    key={place.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${shownTitle(item)} to ${place.title.toLowerCase()}`}
                    onPress={(e) =>
                      handleStopProp(e, () => {
                        setMenuFor(null);
                        void engine.run({ kind: 'setBucket', itemId: item.id, span: place.span, viewTz });
                      })
                    }
                    hitSlop={6}
                    style={[
                      styles.moveChoice,
                      webViewStyle({ cursor: 'pointer' }),
                      { backgroundColor: tokens.goldSoft, borderColor: tokens.borderHover },
                    ]}
                  >
                    <Text style={[styles.moveBtnText, { fontFamily: typography.uiFont, color: tokens.goldText }]}>
                      {place.title}
                    </Text>
                  </Pressable>
                ))
              : null}
          </View>
        </Pressable>
      </div>
    );
  };

  const renderSection = (
    key: BucketKey,
    title: string,
    span: ItemBucket['span'] | null,
    empty: string,
  ): React.ReactElement => {
    const list = buckets?.[key] ?? [];
    const closed = isFolded(key);
    const today = getNowInTimeZone(viewTz).dateStr;
    return (
      <View key={key} style={styles.section} testID={`bucket-${key}`}>
        <View style={styles.sectionHead}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${list.length}`}
            aria-expanded={!closed}
            onPress={() => {
              setFolded(key, !closed);
              redraw((n) => n + 1);
            }}
            style={[styles.foldBtn, webViewStyle({ cursor: 'pointer' })]}
          >
            <Text style={[styles.foldChevron, { color: tokens.textTertiary }]}>{closed ? '▸' : '▾'}</Text>
            <Text
              style={[
                styles.sectionLabel,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.textTertiary },
              ]}
            >
              {title.toUpperCase()} ({list.length})
            </Text>
          </Pressable>
          {key !== 'later' ? (
            <Pressable
              testID={`add-to-${key}`}
              accessibilityRole="button"
              accessibilityLabel={`Add a task for ${title.toLowerCase()}`}
              onPress={() => onNewTask(bucketFor(span, today))}
              style={[styles.addBtn, webViewStyle({ cursor: 'pointer' }), { borderColor: tokens.border }]}
            >
              <Text style={[styles.addGlyph, { color: tokens.goldText }]}>+</Text>
            </Pressable>
          ) : null}
        </View>
        {closed ? null : list.length === 0 ? (
          <Text style={[styles.emptyLine, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>{empty}</Text>
        ) : (
          list.map((item) => renderDrawerCard(item, key))
        )}
      </View>
    );
  };

  return (
    <View
      style={[
        styles.drawer,
        glassBlurStyle(),
        {
          backgroundColor: tokens.glassStrong,
          borderLeftColor: tokens.border,
        },
      ]}
    >
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: tokens.border }]}>
        <View style={styles.headerTitleGroup}>
          <Text
            style={[
              styles.headerTitle,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            TBD & Tasks
          </Text>
          <View
            style={[styles.countPill, { backgroundColor: tokens.surface }]}
          >
            <Text
              style={[
                styles.countText,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              {items.length}
            </Text>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close TBD drawer"
          onPress={onClose}
          style={[
            styles.closeBtn,
            webViewStyle({ cursor: 'pointer' }),
            { borderColor: tokens.border },
          ]}
        >
          <Text style={[styles.closeGlyph, { color: tokens.textSecondary }]}>
            ✕
          </Text>
        </Pressable>
      </View>

      {/* Quick Create Row */}
      <View style={[styles.actionsRow, { borderBottomColor: tokens.border }]}>
        <Pressable
          accessibilityRole="button"
          onPress={onNewTbd}
          style={({ pressed }) => [
            styles.newBtn,
            webViewStyle({ cursor: 'pointer', borderStyle: 'dashed' }),
            {
              backgroundColor: tokens.tealSoft,
              borderColor: tokens.teal,
            },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.newBtnText,
              { fontFamily: typography.uiFont, color: tokens.tealText },
            ]}
          >
            + New TBD
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => onNewTask()}
          style={({ pressed }) => [
            styles.newBtn,
            webViewStyle({ cursor: 'pointer' }),
            {
              backgroundColor: tokens.goldSoft,
              borderColor: tokens.gold,
            },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.newBtnText,
              { fontFamily: typography.uiFont, color: tokens.goldText },
            ]}
          >
            + New Task
          </Text>
        </Pressable>
      </View>

      <Text
        style={[
          styles.dragHint,
          { fontFamily: typography.uiFont, color: tokens.textTertiary },
        ]}
      >
        Drag onto the grid or click Schedule
      </Text>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {buckets ? (
          <>
            {PLACES.slice(0, 2).map((place) => renderSection(place.key, place.title, place.span, place.empty))}
            {buckets.later.length > 0 ? renderSection('later', 'Later', null, '') : null}
            {renderSection('someday', 'Someday', null, PLACES[2].empty)}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: {
    width: 300,
    flexShrink: 0,
    borderLeftWidth: 1,
    minHeight: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  countText: {
    fontSize: 11,
    fontWeight: '600',
  },
  closeBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 12,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  newBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  newBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dragHint: {
    fontSize: 11,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 4,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 96,
    gap: 14,
  },
  section: {
    gap: 8,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  foldBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
    flexShrink: 1,
  },
  foldChevron: {
    fontSize: 10,
  },
  addBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addGlyph: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 18,
  },
  emptyLine: {
    fontSize: 12,
    paddingHorizontal: 2,
  },
  moveRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  moveBtn: {
    paddingVertical: 2,
  },
  moveBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  moveChoice: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    paddingHorizontal: 2,
  },
  card: {
    borderRadius: 10,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: 10,
    gap: 6,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  checkbox: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    fontSize: 9,
    fontWeight: '700',
  },
  kindBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  kindBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  bufferBadge: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  scheduleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  scheduleBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  completedTitle: {
    textDecorationLine: 'line-through',
  },
  cardSub: {
    fontSize: 11.5,
  },
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checklistLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
});
