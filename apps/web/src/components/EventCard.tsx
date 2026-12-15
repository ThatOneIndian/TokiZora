import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import type { CalendarItem, LayoutSpan, ProjectedTimedItem } from '../bridge';
import { formatClockRange } from '../utils/clock';
import { resolveCardAccent } from '../utils/layerStyle';
import { useTheme } from '../theme/ThemeContext';
import { formatFixedUtcStartShortInTimezone } from '../utils/dates';
import { canResize } from '../utils/eventDrag';
import { computeEventCardGeometry, eventCardDensity } from '../utils/eventLayout';
import { softEdge, softFill } from '../utils/soften';
import { copiesSpoken } from '../utils/copies';
import { tentativeSpoken, tentativeSurface } from '../utils/tentative';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { CopyStrips } from './CopyStrips';
import { TentativeMark } from './TentativeMark';
import { shownTitle } from '../utils/shownTitle';

export interface EventCardProps {
  projected: ProjectedTimedItem;
  secondaryTimeZones?: string[];
  isSelected?: boolean;
  /** Gives the card and its wings an opaque ground, for a column that is not a plain colour. */
  grounded?: boolean;
  /** A repeating event with "Soften repeating events" on: less fill and a lighter edge, same text. */
  softened?: boolean;
  onPress: (item: CalendarItem) => void;
  onNudge: (projected: ProjectedTimedItem, deltaMin: number) => void;
  onToggleComplete: (projected: ProjectedTimedItem) => void;
  /** Its landing place is shown elsewhere; this is where it came from. */
  isDragged?: boolean;
}

/** Fingers cannot hover, so the grip stays visible for them. */
const TOUCH_ONLY =
  typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches;

interface WingBlockProps {
  span: LayoutSpan & { topOffset: number };
  hatchVar: string;
  label: string;
  borderColor: string;
  textColor: string;
  ground?: string;
  position: 'top' | 'middle' | 'bottom';
  /** Small trailing caption, e.g. `✦ auto` for auto-estimated travel. */
  caption?: string;
  captionColor?: string;
  captionTestID?: string;
}

function WingBlock({
  span,
  hatchVar,
  label,
  borderColor,
  textColor,
  ground,
  position,
  caption,
  captionColor,
  captionTestID,
}: WingBlockProps): React.ReactElement | null {
  const { typography } = useTheme();

  if (span.heightPx <= 0.5) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={[
        styles.wing,
        webViewStyle({
          backgroundImage: hatchVar,
        }),
        position === 'top'
          ? styles.wingTop
          : position === 'middle'
            ? styles.wingMiddle
            : styles.wingBottom,
        {
          top: span.topOffset,
          height: span.heightPx,
          borderColor,
          backgroundColor: ground,
        },
      ]}
    >
      {span.heightPx >= 12 && (
        <View style={styles.wingLabelRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.wingText,
              typography.tabularNumsStyle,
              {
                fontFamily: typography.uiFont,
                color: textColor,
              },
            ]}
          >
            {label}
          </Text>
          {caption ? (
            <Text
              testID={captionTestID}
              numberOfLines={1}
              style={[
                styles.wingText,
                styles.wingCaption,
                { fontFamily: typography.uiFont, color: captionColor ?? textColor },
              ]}
            >
              {caption}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

export function EventCard({
  projected,
  secondaryTimeZones = [],
  isSelected = false,
  grounded = false,
  softened: asksSoftened = false,
  onPress,
  onNudge,
  onToggleComplete,
  isDragged = false,
}: EventCardProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [hovered, setHovered] = useState(false);

  const {
    item,
    startLabel,
    endLabel,
    isFloating,
    isRecurring,
    columnIndex,
    columnCount,
    hasBufferConflict,
    hasCoreConflict,
    readOnly = false,
    busyOnly = false,
  } = projected;

  const geometry = computeEventCardGeometry(projected);
  const {
    outerTop,
    outerHeight,
    coreTopOffset,
    coreHeight: renderedCoreHeight,
    prepSpan,
    travelSpan,
    recoverySpan,
  } = geometry;

  const safeCols = Math.max(1, columnCount);
  const leftPct = `${(columnIndex / safeCols) * 100}%` as const;
  const widthPct = `${100 / safeCols}%` as const;

  const { color: accent } = resolveCardAccent(projected, tokens);
  const ground = grounded ? tokens.surface : undefined;
  const showControls = (hovered || isSelected) && !readOnly;
  const { layout, titleLines } = eventCardDensity(renderedCoreHeight);
  const isCompact = layout !== 'full';
  const titleOnly = layout === 'title';
  const showLocation =
    renderedCoreHeight >= 54 && item.location.trim().length > 0;
  const doneChecklist = item.checklist.filter((c) => c.done).length;
  const totalChecklist = item.checklist.length;

  const tentative = tentativeSurface(item, tokens.glass, hasCoreConflict || hasBufferConflict ? tokens.coral : accent);
  const softened = asksSoftened && !tentative;
  const coreBorderColor =
    hasCoreConflict || hasBufferConflict
      ? tokens.coral
      : isSelected || hovered
        ? tokens.borderHover
        : softened
          ? softEdge(tokens.border)
          : tokens.border;
  const solid = grounded ? tokens.elevated : tokens.glass;
  // A grounded card keeps its opaque ground, with the lighter fill laid over it.
  const softOver = softened && grounded ? `linear-gradient(${softFill(solid)}, ${softFill(solid)})` : undefined;

  const titleText = (
    <View style={styles.titleGroup}>
      <Text
        testID="event-card-title"
        numberOfLines={titleLines}
        style={[
          styles.title,
          isCompact && styles.titleCompact,
          item.isCompleted && styles.completedTitle,
          { fontFamily: typography.uiFont, color: tokens.textPrimary },
        ]}
      >
        {busyOnly ? 'Busy' : shownTitle(item)}
      </Text>
      <TentativeMark item={item} fontSize={isCompact ? 11.5 : 13} lineHeight={isCompact ? 14 : 16} />
    </View>
  );

  const handleStopProp = (
    e: GestureResponderEvent,
    fn: () => void,
  ): void => {
    e.stopPropagation?.();
    fn();
  };

  return (
    <View
      style={[
        styles.outerContainer,
        {
          top: outerTop,
          height: outerHeight,
          left: leftPct,
          width: widthPct,
          zIndex: isSelected ? 24 : hovered ? 22 : 12 + columnIndex,
        },
      ]}
    >
      {prepSpan && (
        <WingBlock
          span={prepSpan}
          hatchVar="var(--tz-hatch-prep)"
          label={`${prepSpan.durationMin}m prep`}
          borderColor={hasBufferConflict ? tokens.coral : tokens.goldSoft}
          textColor={hasBufferConflict ? tokens.coralText : tokens.goldText}
          position="top"
          ground={ground}
        />
      )}

      {travelSpan && (
        <WingBlock
          span={travelSpan}
          hatchVar="var(--tz-hatch-travel)"
          label={`${travelSpan.durationMin}m travel`}
          borderColor={hasBufferConflict ? tokens.coral : tokens.tealSoft}
          textColor={hasBufferConflict ? tokens.coralText : tokens.tealText}
          position={prepSpan ? 'middle' : 'top'}
          ground={ground}
          caption={projected.travelAuto ? '✦ auto' : undefined}
          captionColor={hasBufferConflict ? tokens.coralText : tokens.goldText}
          captionTestID="travel-auto-badge"
        />
      )}

      <Pressable
        {...({ dataSet: { eventCard: projected.occurrenceId } } as object)}
        accessibilityRole="button"
        accessibilityLabel={`${busyOnly ? 'Busy' : shownTitle(item)} ${projected.zoneLabel ?? `${startLabel} to ${endLabel}`}${readOnly ? ', read-only' : ''}${tentativeSpoken(item)}${copiesSpoken(item)}`}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onPress={() => onPress(item)}
        style={[
          styles.coreCard,
          isCompact && styles.coreCardCompact,
          glassBlurStyle(),
          webViewStyle({
            cursor: 'pointer',
            transition: 'border-color 140ms ease, box-shadow 140ms ease',
            ...(busyOnly
              ? {
                  backgroundImage: `repeating-linear-gradient(-45deg, ${tokens.border} 0px, ${tokens.border} 4px, transparent 4px, transparent 9px)`,
                }
              : softOver
                ? { backgroundImage: softOver }
                : {}),
          }),
          {
            top: coreTopOffset,
            height: renderedCoreHeight,
            backgroundColor: softened ? (grounded ? tokens.surface : softFill(solid)) : solid,
            borderColor: coreBorderColor,
            borderLeftColor: accent,
            opacity: isDragged ? 0.35 : item.isCompleted ? 0.62 : 1,
          },
          tentative,
          tentative && grounded && { backgroundColor: tokens.surface },
        ]}
      >
        <CopyStrips item={item} />
        <View style={styles.topRow}>
          <View style={styles.metaLeft}>
            {item.kind === 'task' && !readOnly && (
              <Pressable
                accessibilityRole="checkbox"
                aria-checked={item.isCompleted}
                onPress={(e) =>
                  handleStopProp(e, () => onToggleComplete(projected))
                }
                style={[
                  styles.checkbox,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    borderColor: item.isCompleted ? tokens.gold : tokens.textTertiary,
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

            {titleOnly ? (
              titleText
            ) : (
              <Text
                numberOfLines={1}
                style={[
                  styles.timeLabel,
                  isCompact && styles.timeLabelCompact,
                  projected.zoneLabel !== undefined && styles.zoneLabel,
                  typography.tabularNumsStyle,
                  {
                    fontFamily: typography.uiFont,
                    color: tokens.textSecondary,
                  },
                ]}
              >
                {projected.zoneLabel ?? formatClockRange(projected.startMin, projected.endMin)}
              </Text>
            )}

            {!isFloating &&
              !isCompact &&
              projected.zoneLabel === undefined &&
              secondaryTimeZones.length > 0 &&
              (() => {
                const secLabel = formatFixedUtcStartShortInTimezone(
                  item.timeMode,
                  secondaryTimeZones[0],
                  projected.date,
                );
                if (!secLabel) {
                  return null;
                }
                return (
                  <Text
                    style={[
                      styles.timeLabel,
                      typography.tabularNumsStyle,
                      {
                        fontFamily: typography.uiFont,
                        color: tokens.tealText,
                        opacity: 0.85,
                      },
                    ]}
                  >
                    · {secLabel}
                  </Text>
                );
              })()}

            {isFloating && !titleOnly && (
              <View
                style={[
                  styles.localBadge,
                  { backgroundColor: tokens.tealSoft },
                ]}
              >
                <Text
                  style={[
                    styles.localBadgeText,
                    { fontFamily: typography.uiFont, color: tokens.tealText },
                  ]}
                >
                  LOCAL
                </Text>
              </View>
            )}

            {readOnly && !busyOnly && (
              <Text
                accessibilityLabel="Read-only"
                style={[styles.lockGlyph, { color: tokens.textSecondary }]}
              >
                🔒
              </Text>
            )}

            {isRecurring && (
              <Text
                style={[
                  styles.recurringGlyph,
                  { color: tokens.textSecondary },
                ]}
              >
                ↻
              </Text>
            )}

            {(hasBufferConflict || hasCoreConflict) && (
              <View
                style={[
                  styles.conflictPill,
                  { backgroundColor: tokens.coralSoft },
                ]}
              >
                <Text
                  style={[
                    styles.conflictText,
                    { fontFamily: typography.uiFont, color: tokens.coralText },
                  ]}
                >
                  !
                </Text>
              </View>
            )}
          </View>

          {showControls && (
            <View style={styles.nudgeRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Nudge 15 minutes earlier"
                onPress={(e) => handleStopProp(e, () => onNudge(projected, -15))}
                style={[
                  styles.nudgeBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: tokens.elevated,
                    borderColor: tokens.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.nudgeText,
                    typography.tabularNumsStyle,
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.textSecondary,
                    },
                  ]}
                >
                  -15m
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Nudge 15 minutes later"
                onPress={(e) => handleStopProp(e, () => onNudge(projected, 15))}
                style={[
                  styles.nudgeBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: tokens.elevated,
                    borderColor: tokens.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.nudgeText,
                    typography.tabularNumsStyle,
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.textSecondary,
                    },
                  ]}
                >
                  +15m
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {!titleOnly && (
          <View style={styles.cardBody}>
            <View style={styles.titleRow}>
              {titleText}

              {totalChecklist > 0 && (
                <View
                  style={[
                    styles.checklistBadge,
                    { backgroundColor: tokens.surface, borderColor: tokens.border },
                  ]}
                >
                  <Text
                    style={[
                      styles.checklistText,
                      typography.tabularNumsStyle,
                      { fontFamily: typography.uiFont, color: tokens.textSecondary },
                    ]}
                  >
                    {doneChecklist}/{totalChecklist}
                  </Text>
                </View>
              )}
            </View>

            {showLocation && (
              <Text
                numberOfLines={1}
                style={[
                  styles.location,
                  webTextStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' }),
                  {
                    fontFamily: typography.uiFont,
                    color: tokens.textTertiary,
                  },
                ]}
              >
                {item.location}
              </Text>
            )}
          </View>
        )}
        {!readOnly && canResize(projected) && (
          <View
            {...({ dataSet: { resizeEdge: 'true' } } as object)}
            style={[styles.resizeEdge, webViewStyle({ cursor: 'ns-resize' })]}
          >
            {(showControls || TOUCH_ONLY) && renderedCoreHeight >= 44 && (
              <View style={[styles.resizeGrip, { backgroundColor: tokens.textTertiary }]} />
            )}
          </View>
        )}
      </Pressable>

      {recoverySpan && (
        <WingBlock
          span={recoverySpan}
          hatchVar="var(--tz-hatch-recovery)"
          label={`${recoverySpan.durationMin}m recovery`}
          borderColor={hasBufferConflict ? tokens.coral : tokens.blueSoft}
          textColor={hasBufferConflict ? tokens.coralText : tokens.blueText}
          position="bottom"
          ground={ground}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  resizeEdge: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resizeGrip: {
    width: 22,
    height: 2,
    borderRadius: 1,
  },
  lockGlyph: {
    fontSize: 10,
  },
  outerContainer: {
    position: 'absolute',
    paddingHorizontal: 2,
  },
  wing: {
    position: 'absolute',
    left: 2,
    right: 2,
    borderWidth: 1,
    paddingHorizontal: 6,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  wingTop: {
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
    borderBottomWidth: 0,
  },
  wingMiddle: {
    borderRadius: 0,
    borderBottomWidth: 0,
  },
  wingBottom: {
    borderBottomLeftRadius: 6,
    borderBottomRightRadius: 6,
    borderTopWidth: 0,
  },
  wingLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
  },
  // On narrow phone columns the label shortens ("38m tr…"), never the `✦ auto` badge.
  wingCaption: {
    flexShrink: 0,
  },
  wingText: {
    flexShrink: 1,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  coreCard: {
    position: 'absolute',
    left: 2,
    right: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderLeftWidth: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
    gap: 2,
  },
  coreCardCompact: {
    paddingVertical: 1,
    gap: 0,
    justifyContent: 'center',
  },
  // Column wrap: a location that does not fit under the title moves to a second, clipped column
  // and disappears whole instead of being sliced through the middle.
  cardBody: {
    flexShrink: 1,
    minHeight: 0,
    flexWrap: 'wrap',
    alignContent: 'flex-start',
    overflow: 'hidden',
    gap: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  metaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    flexWrap: 'wrap',
    overflow: 'hidden',
  },
  checkbox: {
    width: 13,
    height: 13,
    borderRadius: 3.5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 10,
  },
  timeLabel: {
    fontSize: 10.5,
    fontWeight: '500',
    lineHeight: 14,
  },
  timeLabelCompact: {
    fontSize: 9.5,
    lineHeight: 13,
  },
  zoneLabel: { flexShrink: 1 },
  localBadge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  localBadgeText: {
    fontSize: 8.5,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  recurringGlyph: {
    fontSize: 11,
    fontWeight: '600',
  },
  conflictPill: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  conflictText: {
    fontSize: 10,
    fontWeight: '700',
  },
  nudgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  nudgeBtn: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
  },
  nudgeText: {
    fontSize: 9.5,
    fontWeight: '600',
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 3,
    flexShrink: 1,
    minWidth: 0,
  },
  titleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 16,
    flexShrink: 1,
  },
  titleCompact: {
    fontSize: 11.5,
    lineHeight: 14,
  },
  completedTitle: {
    textDecorationLine: 'line-through',
  },
  checklistBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    borderWidth: 1,
  },
  checklistText: {
    fontSize: 9.5,
    lineHeight: 10,
    fontWeight: '600',
  },
  location: {
    width: '100%',
    fontSize: 11,
    lineHeight: 14,
  },
});
