import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  Buffers,
  CalendarItem,
  ChecklistItem,
  ItemKind,
  Layer,
  TimeMode,
} from '../bridge';
import { ItemAlertSection } from '../desktop/ItemAlertSection';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import {
  convertItemTimeMode,
  createItemId,
  diffDateDays,
  formatFixedUtcInTimezone,
  getNowInTimeZone,
  getTimezoneOption,
} from '../utils/dates';
import {
  buildTimeModeFromInspectorFields,
  extractEditableDates,
  MAX_BUFFER_MIN,
  prepareInspectorSaveItem,
  timedEndDate,
  timedSpanOf,
  validateInspectorFields,
  type InspectorScheduleKind,
  type TimedSpan,
} from '../utils/inspector';
import {
  isLayerReadOnly,
  myRoleOf,
  roleLabel,
  calendarChoices,
  layerDisplayName,
} from '../utils/layers';
import {
  isFluidTimezone,
  isRecurringFixedUtcMaster,
  stampOriginTz,
  withFluidTimezone,
} from '../utils/recurrenceTz';
import { REPEAT_OPTIONS, chooseRepeat, isYearly, chooseRepeatAfterDone } from '../utils/seriesEdit';
import { CountsFromField, RepeatAfterField } from './RepeatExtras';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { Backdrop, LayerModal } from './LayerModal';
import { ChipButton, Toggle } from './SheetKit';
import { ClockField } from './ClockField';
import { CopiesLine } from './CopyStrips';
import { CountdownToggle } from './CountdownToggle';
import { DuplicateTo } from './DuplicateTo';
import { clockText } from '../utils/clock';
import {
  TravelInspectorSection,
  type InspectorTravel,
} from './TravelInspectorSection';
import { SaveAsTemplate } from './SaveAsTemplate';
import { TentativeRow } from './TentativeRow';
import { FlexibleToggle } from './FlexibleToggle';
import { BucketChips } from './BucketChips';
import { TripRows } from './TripRows';
import { SheetToastDock } from './SheetToast';

export interface ItemInspectorProps {
  visible: boolean;
  isNew: boolean;
  initialItem: CalendarItem | null;
  viewTz: string;
  secondaryTimeZones?: string[];
  defaultDateStr: string;
  /** Known layers: drives the calendar picker for new items and the read-only state. */
  layers?: Layer[];
  /** Saving or deleting a repeating item may ask a question first, so the owner closes the form. */
  onSave: (item: CalendarItem, isNew: boolean) => void;
  onDelete: (item: CalendarItem) => void;
  /** Opens a copy, with what is typed so far, as a new item. */
  onDuplicate: (item: CalendarItem) => void;
  /** Saves the stored item as a file to send to someone. */
  onExport: (item: CalendarItem) => void;
  onClose: () => void;
  /**
   * The stored master when `initialItem` is an occurrence of a repeating series. Lets the
   * "Fluid timezone" switch show on occurrences (grid cards are always occurrences).
   */
  seriesMaster?: CalendarItem | null;
  /** Applies the series-wide fluid setting immediately (its own undoable change). */
  onSetSeriesFluid?: (fluid: boolean) => void;
  /** Personal auto-travel plan for this item (docs/TRAVEL.md); absent hides the section. */
  travel?: InspectorTravel | null;
}

const KIND_OPTIONS: { kind: ItemKind; label: string }[] = [
  { kind: 'event', label: 'Event' },
  { kind: 'task', label: 'Task' },
  { kind: 'tbdDraft', label: 'TBD Draft' },
  { kind: 'context', label: 'Context' },
];

const ACCENT_SWATCHES = [
  { hex: '#7C9EF8', label: 'Periwinkle' },
  { hex: '#64D2C5', label: 'Teal' },
  { hex: '#E8C87A', label: 'Gold' },
  { hex: '#E684A7', label: 'Sakura' },
  { hex: '#F07178', label: 'Coral' },
] as const;

export function ItemInspector({
  visible,
  isNew,
  initialItem,
  viewTz,
  secondaryTimeZones = [],
  defaultDateStr,
  layers = [],
  onSave,
  onDelete,
  onDuplicate,
  onExport,
  onClose,
  seriesMaster = null,
  onSetSeriesFluid,
  travel = null,
}: ItemInspectorProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const layer = useModalLayer(visible);

  const [draft, setDraft] = useState<CalendarItem | null>(null);
  const [scheduleKind, setScheduleKind] =
    useState<InspectorScheduleKind>('fixedUtc');
  const [entryTz, setEntryTz] = useState(viewTz);
  const [dateStr, setDateStr] = useState(defaultDateStr);
  const [endDateStr, setEndDateStr] = useState(defaultDateStr);
  const [timedSpan, setTimedSpan] = useState<TimedSpan>({ days: 0, overnight: false });
  const [startTimeStr, setStartTimeStr] = useState('09:00');
  const [endTimeStr, setEndTimeStr] = useState('10:00');
  const [newChecklistText, setNewChecklistText] = useState('');
  const fieldsRef = useRef<View | null>(null);

  const draftLayer = layers.find((l) => l.id === draft?.calendarId);
  const readOnly = !isNew && !!draftLayer && isLayerReadOnly(draftLayer);
  // The changed days of a series would stay behind in the old calendar.
  const canChangeCalendar = isNew || (!!draft && !draft.rrule && !draft.recurrenceMasterId);
  const draftIsSeriesMaster = !!draft && isRecurringFixedUtcMaster(draft);
  const tzAppliesToSeries =
    !draftIsSeriesMaster &&
    !!draft?.recurrenceMasterId &&
    !!seriesMaster &&
    seriesMaster.id === draft.recurrenceMasterId &&
    isRecurringFixedUtcMaster(seriesMaster) &&
    !!onSetSeriesFluid;
  const tzSubject: CalendarItem | null = draftIsSeriesMaster
    ? draft
    : tzAppliesToSeries
      ? seriesMaster
      : null;
  const busyOnly = readOnly && draftLayer?.sharing?.myRole === 'free_busy';
  const autoTravelOn =
    !!travel && travel.settings.enabled && travel.plan !== null && !isNew && !busyOnly;

  // Keyboard users must not be able to tab into fields of a read-only item (web `inert`).
  useEffect(() => {
    const node = fieldsRef.current as unknown as {
      setAttribute?: (k: string, v: string) => void;
      removeAttribute?: (k: string) => void;
    } | null;
    if (!node?.setAttribute) {
      return;
    }
    if (readOnly) {
      node.setAttribute('inert', '');
    } else {
      node.removeAttribute?.('inert');
    }
  }, [readOnly, visible, draft?.id]);

  const entryTzOptions = useMemo(() => {
    const unique: string[] = [viewTz];
    for (const sec of secondaryTimeZones) {
      if (!unique.includes(sec)) {
        unique.push(sec);
      }
    }
    if (
      initialItem?.timeMode.kind === 'floatingLocal' &&
      initialItem.timeMode.originTz &&
      !unique.includes(initialItem.timeMode.originTz)
    ) {
      unique.push(initialItem.timeMode.originTz);
    }
    return unique;
  }, [viewTz, secondaryTimeZones, initialItem]);

  useEffect(() => {
    if (!visible || !initialItem) {
      return;
    }
    const initialEntryTz =
      initialItem.timeMode.kind === 'floatingLocal' &&
      initialItem.timeMode.originTz
        ? initialItem.timeMode.originTz
        : viewTz;
    setEntryTz(initialEntryTz);
    setDraft({
      ...initialItem,
      buffers: { ...initialItem.buffers },
      checklist: initialItem.checklist.map((c) => ({ ...c })),
    });
    const extracted = extractEditableDates(
      initialItem.timeMode,
      initialEntryTz,
      defaultDateStr,
    );
    setScheduleKind(extracted.scheduleKind);
    setDateStr(extracted.dateStr);
    setEndDateStr(extracted.endDateStr);
    setTimedSpan(timedSpanOf(extracted));
    setStartTimeStr(extracted.startTimeStr);
    setEndTimeStr(extracted.endTimeStr);
    setNewChecklistText('');
  }, [visible, initialItem, viewTz, defaultDateStr]);

  if (!visible || !draft) {
    return <></>;
  }

  const timedEndDateStr = timedEndDate(dateStr, timedSpan, startTimeStr, endTimeStr);
  const endDateFor = (kind: InspectorScheduleKind): string =>
    kind === 'allDay' ? endDateStr : timedEndDateStr;

  const buildCurrentTimeMode = (
    targetKind: InspectorScheduleKind,
    targetTz: string = entryTz,
  ): TimeMode =>
    buildTimeModeFromInspectorFields({
      scheduleKind: targetKind,
      dateStr,
      endDateStr: endDateFor(targetKind),
      startTimeStr,
      endTimeStr,
      viewTz: targetTz,
      fallbackDate: defaultDateStr,
    });

  const handleSelectEntryTz = (nextTz: string): void => {
    if (nextTz === entryTz) {
      return;
    }
    // When editing an existing FixedUtc item, re-project its instant into `nextTz`
    // so you see and edit its exact wall-clock date/time in that timezone.
    // When creating a brand-new item, preserve the typed wall-clock time and interpret it in `nextTz`.
    if (scheduleKind === 'fixedUtc' && !isNew) {
      const currentMode = buildCurrentTimeMode('fixedUtc', entryTz);
      const reprojected = extractEditableDates(
        currentMode,
        nextTz,
        defaultDateStr,
      );
      setDateStr(reprojected.dateStr);
      setEndDateStr(reprojected.endDateStr);
      setTimedSpan(timedSpanOf(reprojected));
      setStartTimeStr(reprojected.startTimeStr);
      setEndTimeStr(reprojected.endTimeStr);
    }
    setEntryTz(nextTz);
  };

  const validationHint = validateInspectorFields({
    scheduleKind,
    dateStr,
    endDateStr: endDateFor(scheduleKind),
    startTimeStr,
    endTimeStr,
  });

  const handleToggleTimeMode = (target: 'fixedUtc' | 'floatingLocal'): void => {
    const currentMode = buildCurrentTimeMode(
      scheduleKind === 'unscheduled' || scheduleKind === 'allDay'
        ? 'fixedUtc'
        : scheduleKind,
      entryTz,
    );
    const converted = convertItemTimeMode(currentMode, target, entryTz);
    setDraft((prev) => (prev ? { ...prev, timeMode: converted } : prev));
    setScheduleKind(target);
  };

  const updateBuffer = (field: keyof Buffers, delta: number): void => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextVal = Math.max(
        0,
        Math.min(MAX_BUFFER_MIN, Math.round(prev.buffers[field] + delta)),
      );
      return {
        ...prev,
        buffers: {
          ...prev.buffers,
          [field]: nextVal,
        },
      };
    });
  };

  const handleToggleChecklistItem = (checkId: string): void => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        checklist: prev.checklist.map((item) =>
          item.id === checkId ? { ...item, done: !item.done } : item,
        ),
      };
    });
  };

  const handleAddChecklistItem = (): void => {
    const label = newChecklistText.trim();
    if (!label) {
      return;
    }
    const newItem: ChecklistItem = {
      id: createItemId('chk'),
      label,
      done: false,
    };
    setDraft((prev) =>
      prev ? { ...prev, checklist: [...prev.checklist, newItem] } : prev,
    );
    setNewChecklistText('');
  };

  const handleRemoveChecklistItem = (checkId: string): void => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            checklist: prev.checklist.filter((c) => c.id !== checkId),
          }
        : prev,
    );
  };

  const handleKindChange = (nextKind: ItemKind): void => {
    setDraft((prev) =>
      prev ? { ...prev, kind: nextKind, ...(nextKind === 'task' ? {} : { repeatAfterDays: undefined }) } : prev,
    );
    if (nextKind === 'tbdDraft') {
      setScheduleKind('unscheduled');
    } else if (nextKind === 'context' && scheduleKind === 'unscheduled') {
      setScheduleKind('allDay');
    } else if (
      (nextKind === 'event' || nextKind === 'task') &&
      scheduleKind === 'unscheduled'
    ) {
      // Keep unscheduled for tasks if user wants, or default to fixedUtc for events
      if (nextKind === 'event') {
        setScheduleKind('fixedUtc');
      }
    }
  };

  const prepare = (): CalendarItem =>
    prepareInspectorSaveItem(draft, {
      scheduleKind,
      dateStr,
      endDateStr: endDateFor(scheduleKind),
      startTimeStr,
      endTimeStr,
      viewTz: entryTz,
      fallbackDate: defaultDateStr,
    });

  const handleSave = (): void => {
    if (readOnly) {
      return;
    }
    const prepared = prepare();
    // Only when the rule is new: older series without an origin keep their times.
    const finalItem = initialItem?.rrule ? prepared : stampOriginTz(prepared, entryTz);
    onSave(finalItem, isNew);
  };

  const canRepeat =
    scheduleKind !== 'unscheduled' && (!draft.recurrenceMasterId || seriesMaster !== null);
  const canRepeatAfterDone = draft.kind === 'task' && !draft.recurrenceMasterId;
  const repeatsAfterDone = draft.repeatAfterDays != null;
  const ownRule = initialItem?.rrule ?? null;
  const repeatOptions = REPEAT_OPTIONS.some((opt) => opt.rrule === ownRule)
    ? REPEAT_OPTIONS
    : [...REPEAT_OPTIONS, { rrule: ownRule, label: 'Custom' }];

  const showTimedFields =
    scheduleKind === 'fixedUtc' || scheduleKind === 'floatingLocal';

  return (
    <LayerModal visible={visible} layer={layer} onClose={onClose}>
      <Backdrop label="Close inspector" onClose={onClose} style={styles.backdrop}>
        <View
          style={[
            styles.panel,
            glassBlurStyle(),
            webViewStyle({
              boxShadow: isDark
                ? '-16px 0 48px rgba(0, 0, 0, 0.55)'
                : '-12px 0 36px rgba(20, 22, 43, 0.16)',
            }),
            {
              backgroundColor: tokens.glassStrong,
              borderLeftColor: tokens.borderHover,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: tokens.border }]}>
            <View style={styles.headerLeft}>
              <Text style={[styles.sparkle, { color: tokens.goldText }]}>✦</Text>
              <Text
                style={[
                  styles.headerTitle,
                  { fontFamily: typography.uiFont, color: tokens.textPrimary },
                ]}
              >
                {isNew ? 'New Calendar Item' : 'Inspect & Edit'}
              </Text>
              {draft.recurrenceMasterId && (
                <View
                  style={[
                    styles.recurringTag,
                    { backgroundColor: tokens.blueSoft },
                  ]}
                >
                  <Text
                    style={[
                      styles.recurringTagText,
                      { fontFamily: typography.uiFont, color: tokens.blueText },
                    ]}
                  >
                    ↻ Occurrence
                  </Text>
                </View>
              )}
            </View>

            <Pressable
              testID="inspector-close"
              accessibilityRole="button"
              accessibilityLabel="Close"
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

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
          >
            {readOnly && draftLayer ? (
              <View
                testID="inspector-readonly-banner"
                accessibilityRole="alert"
                style={[
                  styles.lockBanner,
                  { backgroundColor: tokens.tealSoft, borderColor: tokens.teal },
                ]}
              >
                <Text
                  style={[
                    styles.lockBannerText,
                    { fontFamily: typography.uiFont, color: tokens.textPrimary },
                  ]}
                >
                  {busyOnly
                    ? `🔒 Busy only. ${layerDisplayName(draftLayer)} shares just free/busy times with you (${roleLabel(myRoleOf(draftLayer))}).`
                    : `🔒 Read-only. You are a ${roleLabel(myRoleOf(draftLayer)).toLowerCase()} on ${layerDisplayName(draftLayer)}, so this event can't be edited.`}
                </Text>
              </View>
            ) : null}
            {initialItem ? <CopiesLine item={initialItem} /> : null}

            {!readOnly && layers.length > 0 && (isNew || draftLayer) ? (
              <View style={styles.fieldGroup}>
                <Text
                  style={[
                    styles.fieldLabel,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  CALENDAR
                </Text>
                {canChangeCalendar ? (
                  <View style={styles.segmentRow}>
                    {calendarChoices(layers).map((l) => (
                      <ChipButton
                        key={l.id}
                        testID={`inspector-layer-${l.id}`}
                        label={layerDisplayName(l)}
                        tone="neutral"
                        active={draft.calendarId === l.id}
                        accessibilityLabel={`${isNew ? 'Add' : 'Move'} to calendar ${layerDisplayName(l)}`}
                        onPress={() =>
                          setDraft((prev) =>
                            prev ? { ...prev, calendarId: l.id } : prev,
                          )
                        }
                      />
                    ))}
                  </View>
                ) : (
                  <Text
                    style={[
                      styles.calendarName,
                      { fontFamily: typography.uiFont, color: tokens.textPrimary },
                    ]}
                  >
                    {draftLayer ? layerDisplayName(draftLayer) : ''}
                  </Text>
                )}
              </View>
            ) : null}

            <View
              ref={fieldsRef}
              style={[styles.readOnlyFields, readOnly && { opacity: 0.7 }]}
              pointerEvents={readOnly ? 'none' : 'auto'}
            >
            {/* Kind Switcher */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                LAYER / KIND
              </Text>
              <View style={styles.segmentRow}>
                {KIND_OPTIONS.map((opt) => {
                  const active = draft.kind === opt.kind;
                  return (
                    <Pressable
                      key={opt.kind}
                      accessibilityRole="button"
                      onPress={() => handleKindChange(opt.kind)}
                      style={[
                        styles.segmentBtn,
                        webViewStyle({ cursor: 'pointer' }),
                        {
                          backgroundColor: active
                            ? tokens.goldSoft
                            : tokens.surface,
                          borderColor: active ? tokens.gold : tokens.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.segmentText,
                          {
                            fontFamily: typography.uiFont,
                            color: active ? tokens.goldText : tokens.textSecondary,
                            fontWeight: active ? '600' : '500',
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Title */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                TITLE
              </Text>
              <TextInput
                value={draft.title}
                onChangeText={(title) =>
                  setDraft((prev) => (prev ? { ...prev, title } : prev))
                }
                placeholder="Event or task title"
                placeholderTextColor={tokens.textTertiary}
                style={[
                  styles.textInput,
                  webViewStyle({ outlineStyle: 'none' }),
                  {
                    backgroundColor: tokens.surface,
                    borderColor: tokens.border,
                    color: tokens.textPrimary,
                    fontFamily: typography.uiFont,
                  },
                ]}
              />
            </View>

            {/* Time Mode (FixedUtc vs FloatingLocal vs AllDay vs Unscheduled) */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                TIME MODE
              </Text>

              <View style={styles.segmentRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleToggleTimeMode('fixedUtc')}
                  style={[
                    styles.segmentBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor:
                        scheduleKind === 'fixedUtc'
                          ? tokens.blueSoft
                          : tokens.surface,
                      borderColor:
                        scheduleKind === 'fixedUtc'
                          ? tokens.blue
                          : tokens.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        fontFamily: typography.uiFont,
                        color:
                          scheduleKind === 'fixedUtc'
                            ? tokens.blueText
                            : tokens.textSecondary,
                        fontWeight: scheduleKind === 'fixedUtc' ? '600' : '500',
                      },
                    ]}
                  >
                    Fixed UTC
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleToggleTimeMode('floatingLocal')}
                  style={[
                    styles.segmentBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor:
                        scheduleKind === 'floatingLocal'
                          ? tokens.tealSoft
                          : tokens.surface,
                      borderColor:
                        scheduleKind === 'floatingLocal'
                          ? tokens.teal
                          : tokens.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        fontFamily: typography.uiFont,
                        color:
                          scheduleKind === 'floatingLocal'
                            ? tokens.tealText
                            : tokens.textSecondary,
                        fontWeight:
                          scheduleKind === 'floatingLocal' ? '600' : '500',
                      },
                    ]}
                  >
                    Floating Local
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => setScheduleKind('allDay')}
                  style={[
                    styles.segmentBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor:
                        scheduleKind === 'allDay'
                          ? tokens.goldSoft
                          : tokens.surface,
                      borderColor:
                        scheduleKind === 'allDay' ? tokens.gold : tokens.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        fontFamily: typography.uiFont,
                        color:
                          scheduleKind === 'allDay'
                            ? tokens.goldText
                            : tokens.textSecondary,
                      },
                    ]}
                  >
                    All Day
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => setScheduleKind('unscheduled')}
                  style={[
                    styles.segmentBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor:
                        scheduleKind === 'unscheduled'
                          ? tokens.roseSoft
                          : tokens.surface,
                      borderColor:
                        scheduleKind === 'unscheduled'
                          ? tokens.rose
                          : tokens.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        fontFamily: typography.uiFont,
                        color:
                          scheduleKind === 'unscheduled'
                            ? tokens.roseText
                            : tokens.textSecondary,
                      },
                    ]}
                  >
                    TBD
                  </Text>
                </Pressable>
              </View>

              {scheduleKind !== 'unscheduled' && (
                <View style={styles.dateTimeGrid}>
                  <View style={styles.dateCol}>
                    <Text
                      style={[
                        styles.subLabel,
                        {
                          fontFamily: typography.uiFont,
                          color: tokens.textTertiary,
                        },
                      ]}
                    >
                      {scheduleKind === 'allDay' ? 'Start Date' : 'Date'}
                    </Text>
                    <TextInput
                      value={dateStr}
                      onChangeText={setDateStr}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={tokens.textTertiary}
                      style={[
                        styles.textInput,
                        typography.tabularNumsStyle,
                        webViewStyle({ outlineStyle: 'none' }),
                        {
                          backgroundColor: tokens.surface,
                          borderColor: tokens.border,
                          color: tokens.textPrimary,
                          fontFamily: typography.uiFont,
                        },
                      ]}
                    />
                  </View>

                  {scheduleKind === 'allDay' ? (
                    <View style={styles.dateCol}>
                      <Text
                        style={[
                          styles.subLabel,
                          {
                            fontFamily: typography.uiFont,
                            color: tokens.textTertiary,
                          },
                        ]}
                      >
                        End Date
                      </Text>
                      <TextInput
                        value={endDateStr}
                        onChangeText={setEndDateStr}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={tokens.textTertiary}
                        style={[
                          styles.textInput,
                          typography.tabularNumsStyle,
                          webViewStyle({ outlineStyle: 'none' }),
                          {
                            backgroundColor: tokens.surface,
                            borderColor: tokens.border,
                            color: tokens.textPrimary,
                            fontFamily: typography.uiFont,
                          },
                        ]}
                      />
                    </View>
                  ) : showTimedFields ? (
                    <>
                      <View style={styles.timeCol}>
                        <Text
                          style={[
                            styles.subLabel,
                            {
                              fontFamily: typography.uiFont,
                              color: tokens.textTertiary,
                            },
                          ]}
                        >
                          Start
                        </Text>
                        <ClockField
                          value={startTimeStr}
                          onChange={setStartTimeStr}
                          placeholderMin={9 * 60}
                          placeholderTextColor={tokens.textTertiary}
                          style={[
                            styles.textInput,
                            typography.tabularNumsStyle,
                            webViewStyle({ outlineStyle: 'none' }),
                            {
                              backgroundColor: tokens.surface,
                              borderColor: tokens.border,
                              color: tokens.textPrimary,
                              fontFamily: typography.uiFont,
                            },
                          ]}
                        />
                      </View>
                      <View style={styles.timeCol}>
                        <Text
                          style={[
                            styles.subLabel,
                            {
                              fontFamily: typography.uiFont,
                              color: tokens.textTertiary,
                            },
                          ]}
                        >
                          {timedEndDateStr === dateStr
                            ? 'End'
                            : `End (+${diffDateDays(dateStr, timedEndDateStr)}d)`}
                        </Text>
                        <ClockField
                          value={endTimeStr}
                          onChange={setEndTimeStr}
                          placeholderMin={10 * 60}
                          placeholderTextColor={tokens.textTertiary}
                          style={[
                            styles.textInput,
                            typography.tabularNumsStyle,
                            webViewStyle({ outlineStyle: 'none' }),
                            {
                              backgroundColor: tokens.surface,
                              borderColor: tokens.border,
                              color: tokens.textPrimary,
                              fontFamily: typography.uiFont,
                            },
                          ]}
                        />
                      </View>
                    </>
                  ) : null}
                </View>
              )}

              {showTimedFields && entryTzOptions.length > 1 && (
                <View style={styles.tzPickerBlock}>
                  <Text
                    style={[
                      styles.subLabel,
                      {
                        fontFamily: typography.uiFont,
                        color: tokens.textTertiary,
                      },
                    ]}
                  >
                    {scheduleKind === 'floatingLocal'
                      ? 'Origin Timezone (Pinned wall-clock)'
                      : 'Enter Time In Timezone'}
                  </Text>
                  <View style={styles.tzPickerRow}>
                    {entryTzOptions.map((tz) => {
                      const opt = getTimezoneOption(tz);
                      const active = tz === entryTz;
                      return (
                        <Pressable
                          key={tz}
                          accessibilityRole="button"
                          accessibilityLabel={`Use ${opt.label} for event time`}
                          onPress={() => handleSelectEntryTz(tz)}
                          style={[
                            styles.tzChipBtn,
                            webViewStyle({ cursor: 'pointer' }),
                            {
                              backgroundColor: active
                                ? tz === viewTz
                                  ? tokens.goldSoft
                                  : tokens.tealSoft
                                : tokens.surface,
                              borderColor: active
                                ? tz === viewTz
                                  ? tokens.gold
                                  : tokens.teal
                                : tokens.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tzChipText,
                              {
                                fontFamily: typography.uiFont,
                                color: active
                                  ? tz === viewTz
                                    ? tokens.goldText
                                    : tokens.tealText
                                  : tokens.textSecondary,
                                fontWeight: active ? '600' : '500',
                              },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {showTimedFields &&
                entryTzOptions.length > 1 &&
                !validationHint &&
                (() => {
                  const previewMode = buildCurrentTimeMode(scheduleKind, entryTz);
                  if (previewMode.kind === 'floatingLocal') {
                    return (
                      <View
                        style={[
                          styles.tzPreviewBox,
                          {
                            backgroundColor: tokens.tealSoft,
                            borderColor: tokens.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tzPreviewText,
                            typography.tabularNumsStyle,
                            {
                              fontFamily: typography.uiFont,
                              color: tokens.tealText,
                            },
                          ]}
                        >
                          Floating Local · stays pinned at {clockText(startTimeStr)}–
                          {clockText(endTimeStr)} in all timezones (
                          {entryTzOptions
                            .map((tz) => getTimezoneOption(tz).shortLabel)
                            .join(', ')}
                          )
                        </Text>
                      </View>
                    );
                  }
                  if (previewMode.kind === 'fixedUtc') {
                    const otherLines = entryTzOptions
                      .filter((tz) => tz !== entryTz)
                      .map((tz) =>
                        formatFixedUtcInTimezone(previewMode, tz, dateStr),
                      )
                      .filter((v): v is string => Boolean(v));
                    if (otherLines.length === 0) {
                      return null;
                    }
                    return (
                      <View
                        style={[
                          styles.tzPreviewBox,
                          {
                            backgroundColor: tokens.surface,
                            borderColor: tokens.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tzPreviewText,
                            typography.tabularNumsStyle,
                            {
                              fontFamily: typography.uiFont,
                              color: tokens.tealText,
                            },
                          ]}
                        >
                          Also shows as: {otherLines.join('  ·  ')}
                        </Text>
                      </View>
                    );
                  }
                  return null;
                })()}

              {validationHint && (
                <Text
                  style={[
                    styles.validationHint,
                    { fontFamily: typography.uiFont, color: tokens.coralText },
                  ]}
                >
                  {validationHint}
                </Text>
              )}
            </View>

            {scheduleKind === 'unscheduled' ? (
              <BucketChips
                item={draft}
                today={getNowInTimeZone(viewTz).dateStr}
                disabled={readOnly}
                onChange={(bucket) => setDraft((prev) => (prev ? { ...prev, bucket } : prev))}
              />
            ) : null}

            {canRepeat || canRepeatAfterDone ? (
              <View style={styles.fieldGroup} testID="inspector-repeats">
                <Text
                  style={[
                    styles.fieldLabel,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  REPEATS
                </Text>
                <View style={styles.segmentRow}>
                  {(canRepeat ? repeatOptions : repeatOptions.slice(0, 1)).map((opt) => (
                    <ChipButton
                      key={opt.label}
                      label={opt.label}
                      tone="neutral"
                      active={!repeatsAfterDone && opt.rrule === (draft.rrule ?? null)}
                      accessibilityLabel={`Repeats: ${opt.label}`}
                      onPress={() => setDraft((prev) => (prev ? chooseRepeat(prev, opt.rrule) : prev))}
                    />
                  ))}
                  {canRepeatAfterDone ? (
                    <ChipButton
                      testID="repeat-after-done"
                      label="Days after it is done…"
                      tone="neutral"
                      active={repeatsAfterDone}
                      accessibilityLabel="Repeats: some days after it is done"
                      onPress={() => setDraft((prev) => (prev ? chooseRepeatAfterDone(prev, prev.repeatAfterDays) : prev))}
                    />
                  ) : null}
                </View>
                {repeatsAfterDone && draft.repeatAfterDays != null ? (
                  <RepeatAfterField
                    value={draft.repeatAfterDays}
                    onChange={(repeatAfterDays) => setDraft((prev) => (prev ? { ...prev, repeatAfterDays } : prev))}
                  />
                ) : null}
                {isYearly(draft.rrule) ? (
                  <CountsFromField
                    value={draft.startYear}
                    ownYear={Number(dateStr.slice(0, 4))}
                    onChange={(startYear) => setDraft((prev) => (prev ? { ...prev, startYear } : prev))}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Attached Commute & Prep Buffers */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                BUFFERS (ATTACHED WINGS)
              </Text>
              <View style={styles.buffersCard}>
                {(
                  [
                    { key: 'prepMin', label: 'Prep', accent: tokens.gold },
                    { key: 'travelMin', label: 'Travel', accent: tokens.teal },
                    {
                      key: 'recoveryMin',
                      label: 'Recovery',
                      accent: tokens.blue,
                    },
                  ] as const
                ).map((buf) => (
                  <View
                    key={buf.key}
                    style={[
                      styles.bufferRow,
                      {
                        backgroundColor: tokens.surface,
                        borderColor: tokens.border,
                      },
                    ]}
                  >
                    <View style={styles.bufferLabelGroup}>
                      <View
                        style={[
                          styles.bufferDot,
                          { backgroundColor: buf.accent },
                        ]}
                      />
                      <Text
                        style={[
                          styles.bufferLabel,
                          {
                            fontFamily: typography.uiFont,
                            color: tokens.textPrimary,
                          },
                        ]}
                      >
                        {buf.label}
                      </Text>
                    </View>

                    {buf.key === 'travelMin' && autoTravelOn ? (
                      <View style={styles.stepperGroup} testID="travel-manual-readonly">
                        <Text
                          testID="travel-manual-value"
                          accessibilityLabel={
                            travel?.auto
                              ? `Travel buffer is automatic, ${travel.auto.minutes} minutes`
                              : `Travel buffer is ${draft.buffers.travelMin} minutes (manual until an estimate arrives)`
                          }
                          style={[
                            styles.bufferValue,
                            typography.tabularNumsStyle,
                            {
                              fontFamily: typography.uiFont,
                              color: travel?.auto ? tokens.goldText : tokens.textSecondary,
                            },
                          ]}
                        >
                          {travel?.auto
                            ? `✦ auto ${travel.auto.minutes}m`
                            : `${draft.buffers.travelMin}m`}
                        </Text>
                      </View>
                    ) : (
                    <View style={styles.stepperGroup}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Decrease ${buf.label} buffer`}
                        onPress={() => updateBuffer(buf.key, -5)}
                        style={[
                          styles.stepBtn,
                          webViewStyle({ cursor: 'pointer' }),
                          { borderColor: tokens.border },
                        ]}
                      >
                        <Text
                          style={[
                            styles.stepText,
                            { color: tokens.textSecondary },
                          ]}
                        >
                          −5
                        </Text>
                      </Pressable>

                      <Text
                        style={[
                          styles.bufferValue,
                          typography.tabularNumsStyle,
                          {
                            fontFamily: typography.uiFont,
                            color:
                              draft.buffers[buf.key] > 0
                                ? buf.accent
                                : tokens.textTertiary,
                          },
                        ]}
                      >
                        {draft.buffers[buf.key]}m
                      </Text>

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Increase ${buf.label} buffer`}
                        onPress={() => updateBuffer(buf.key, 5)}
                        style={[
                          styles.stepBtn,
                          webViewStyle({ cursor: 'pointer' }),
                          { borderColor: tokens.border },
                        ]}
                      >
                        <Text
                          style={[
                            styles.stepText,
                            { color: tokens.textSecondary },
                          ]}
                        >
                          +5
                        </Text>
                      </Pressable>
                    </View>
                    )}
                  </View>
                ))}
              </View>
            </View>

            {scheduleKind !== 'unscheduled' ? (
              <TentativeRow
                value={draft.isTentative === true}
                readOnly={readOnly}
                onChange={(isTentative) => setDraft((prev) => (prev ? { ...prev, isTentative } : prev))}
              />
            ) : null}

            {showTimedFields ? (
              <FlexibleToggle
                item={draft}
                disabled={readOnly}
                onChange={(isFlexible) => setDraft((prev) => (prev ? { ...prev, isFlexible } : prev))}
              />
            ) : null}

            <TripRows
              item={draft}
              readOnly={readOnly}
              viewTz={viewTz}
              secondaryTimeZones={secondaryTimeZones}
              onChange={(patch) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
            />

            {!readOnly && (draft.timeMode.kind === 'fixedUtc' || draft.timeMode.kind === 'floatingLocal') ? (
              <ItemAlertSection
                value={draft.alertLeadMin ?? undefined}
                urgent={draft.isUrgent === true}
                calendar={draftLayer && { name: layerDisplayName(draftLayer), alertLeadMin: draftLayer.subscription.alertLeadMin }}
                onChange={(alertLeadMin) =>
                  setDraft((prev) => (prev ? { ...prev, alertLeadMin } : prev))
                }
                onUrgentChange={(urgent) =>
                  setDraft((prev) => (prev ? { ...prev, isUrgent: urgent || undefined } : prev))
                }
              />
            ) : null}

            {/* Location & Notes */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                LOCATION
              </Text>
              <TextInput
                value={draft.location}
                onChangeText={(location) =>
                  setDraft((prev) => (prev ? { ...prev, location } : prev))
                }
                placeholder="Room, address, or video link"
                placeholderTextColor={tokens.textTertiary}
                style={[
                  styles.textInput,
                  webViewStyle({ outlineStyle: 'none' }),
                  {
                    backgroundColor: tokens.surface,
                    borderColor: tokens.border,
                    color: tokens.textPrimary,
                    fontFamily: typography.uiFont,
                  },
                ]}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                NOTES
              </Text>
              <TextInput
                value={draft.notes}
                onChangeText={(notes) =>
                  setDraft((prev) => (prev ? { ...prev, notes } : prev))
                }
                placeholder="Context, agenda, or travel notes..."
                placeholderTextColor={tokens.textTertiary}
                multiline
                numberOfLines={3}
                style={[
                  styles.textArea,
                  webViewStyle({ outlineStyle: 'none' }),
                  {
                    backgroundColor: tokens.surface,
                    borderColor: tokens.border,
                    color: tokens.textPrimary,
                    fontFamily: typography.uiFont,
                  },
                ]}
              />
            </View>

            {/* Interactive Checklist */}
            <View style={styles.fieldGroup}>
              <Text
                style={[
                  styles.fieldLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                CHECKLIST ({draft.checklist.filter((c) => c.done).length}/
                {draft.checklist.length})
              </Text>

              <View style={styles.checklistBox}>
                {draft.checklist.map((chk) => (
                  <View
                    key={chk.id}
                    style={[
                      styles.checkRow,
                      {
                        backgroundColor: tokens.surface,
                        borderColor: tokens.border,
                      },
                    ]}
                  >
                    <Pressable
                      accessibilityRole="checkbox"
                      aria-checked={chk.done}
                      onPress={() => handleToggleChecklistItem(chk.id)}
                      style={[
                        styles.checkHit,
                        webViewStyle({ cursor: 'pointer' }),
                      ]}
                    >
                      <View
                        style={[
                          styles.checkbox,
                          {
                            borderColor: chk.done
                              ? tokens.gold
                              : tokens.textTertiary,
                            backgroundColor: chk.done
                              ? tokens.gold
                              : 'transparent',
                          },
                        ]}
                      >
                        {chk.done && (
                          <Text
                            style={[styles.checkmark, { color: tokens.sky }]}
                          >
                            ✓
                          </Text>
                        )}
                      </View>
                      <Text
                        style={[
                          styles.checkLabel,
                          chk.done && styles.completedText,
                          {
                            fontFamily: typography.uiFont,
                            color: chk.done
                              ? tokens.textTertiary
                              : tokens.textPrimary,
                          },
                        ]}
                      >
                        {chk.label}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${chk.label}`}
                      onPress={() => handleRemoveChecklistItem(chk.id)}
                      style={[
                        styles.removeCheckBtn,
                        webViewStyle({ cursor: 'pointer' }),
                      ]}
                    >
                      <Text
                        style={[
                          styles.removeCheckText,
                          { color: tokens.textTertiary },
                        ]}
                      >
                        ✕
                      </Text>
                    </Pressable>
                  </View>
                ))}

                <View style={styles.addCheckRow}>
                  <TextInput
                    value={newChecklistText}
                    onChangeText={setNewChecklistText}
                    onSubmitEditing={handleAddChecklistItem}
                    placeholder="Add checklist step..."
                    placeholderTextColor={tokens.textTertiary}
                    style={[
                      styles.textInput,
                      styles.addCheckInput,
                      webViewStyle({ outlineStyle: 'none' }),
                      {
                        backgroundColor: tokens.surface,
                        borderColor: tokens.border,
                        color: tokens.textPrimary,
                        fontFamily: typography.uiFont,
                      },
                    ]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleAddChecklistItem}
                    style={[
                      styles.addCheckBtn,
                      webViewStyle({ cursor: 'pointer' }),
                      {
                        backgroundColor: tokens.goldSoft,
                        borderColor: tokens.borderHover,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.addCheckBtnText,
                        { fontFamily: typography.uiFont, color: tokens.goldText },
                      ]}
                    >
                      Add
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>

            {/* Repeating FixedUtc series: origin timezone + per-item fluid toggle. Shown for the
                master itself (new series) and for any occurrence of a stored series. */}
            {tzSubject ? (
              <View
                testID="inspector-recurrence-tz"
                style={[
                  styles.tzCard,
                  { backgroundColor: tokens.glass, borderColor: tokens.border },
                ]}
              >
                <View style={styles.tzCardText}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { fontFamily: typography.uiFont, color: tokens.textTertiary },
                    ]}
                  >
                    REPEATING · TIMEZONE
                  </Text>
                  <Text
                    style={[
                      styles.calendarName,
                      { fontFamily: typography.uiFont, color: tokens.textPrimary },
                    ]}
                  >
                    Fluid timezone (follow current location)
                  </Text>
                  <Text
                    style={[
                      styles.tzHint,
                      typography.tabularNumsStyle,
                      { fontFamily: typography.uiFont, color: tokens.textSecondary },
                    ]}
                  >
                    {isFluidTimezone(tzSubject)
                      ? 'Following your current location'
                      : `Origin timezone: ${tzSubject.originTz ?? viewTz}`}
                  </Text>
                  <Text
                    style={[
                      styles.tzHint,
                      { fontFamily: typography.uiFont, color: tokens.textSecondary },
                    ]}
                  >
                    {tzAppliesToSeries ? 'Applies to every occurrence in this series. ' : ''}
                    {isFluidTimezone(tzSubject)
                      ? 'Each occurrence keeps its clock time in whichever timezone you are viewing.'
                      : 'Occurrences keep their clock time in the origin timezone, wherever you view them from.'}
                  </Text>
                </View>
                <Toggle
                  testID="toggle-fluid-timezone"
                  label="Fluid timezone (follow current location)"
                  value={isFluidTimezone(tzSubject)}
                  disabled={readOnly}
                  onChange={(fluid) => {
                    if (tzAppliesToSeries) {
                      onSetSeriesFluid?.(fluid);
                    } else {
                      setDraft((prev) =>
                        prev ? withFluidTimezone(prev, fluid, entryTz) : prev,
                      );
                    }
                  }}
                />
              </View>
            ) : null}

            <CountdownToggle
              item={draft}
              scheduled={scheduleKind !== 'unscheduled'}
              disabled={readOnly}
              onChange={(countdown) => setDraft((prev) => (prev ? { ...prev, countdown } : prev))}
            />

            {/* Accent Color Swatches & Completion */}
            <View style={styles.metaFooterRow}>
              <View style={styles.swatchGroup}>
                <Text
                  style={[
                    styles.fieldLabel,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  ACCENT
                </Text>
                <View style={styles.swatchRow}>
                  {ACCENT_SWATCHES.map((sw) => {
                    const active =
                      (draft.colorHex ?? '').toUpperCase() === sw.hex;
                    return (
                      <Pressable
                        key={sw.hex}
                        accessibilityRole="button"
                        accessibilityLabel={sw.label}
                        onPress={() =>
                          setDraft((prev) =>
                            prev ? { ...prev, colorHex: sw.hex } : prev,
                          )
                        }
                        style={[
                          styles.swatch,
                          webViewStyle({ cursor: 'pointer' }),
                          {
                            backgroundColor: sw.hex,
                            borderColor: active
                              ? tokens.textPrimary
                              : 'transparent',
                          },
                        ]}
                      />
                    );
                  })}
                </View>
              </View>

              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  setDraft((prev) =>
                    prev ? { ...prev, isCompleted: !prev.isCompleted } : prev,
                  )
                }
                style={[
                  styles.completeToggle,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: draft.isCompleted
                      ? tokens.goldSoft
                      : tokens.surface,
                    borderColor: draft.isCompleted
                      ? tokens.gold
                      : tokens.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.completeToggleText,
                    {
                      fontFamily: typography.uiFont,
                      color: draft.isCompleted
                        ? tokens.goldText
                        : tokens.textSecondary,
                    },
                  ]}
                >
                  {draft.isCompleted ? '✓ Completed' : 'Mark Complete'}
                </Text>
              </Pressable>
            </View>
            </View>

            {/* Sidecar travel plan: outside the inert block so it also works on read-only shared
                calendars (it never edits the shared item). Free/busy items are redacted. */}
            {travel && !isNew && !busyOnly ? (
              <TravelInspectorSection travel={travel} location={draft.location} />
            ) : null}

            {initialItem && !isNew && !busyOnly ? (
              <View style={styles.shareRow}>
                <ChipButton
                  testID="inspector-duplicate"
                  label="Duplicate"
                  tone="neutral"
                  accessibilityLabel="Duplicate as a new item"
                  onPress={() => onDuplicate(prepare())}
                />
                <DuplicateTo getItem={prepare} />
                {readOnly ? null : <SaveAsTemplate getItem={prepare} />}
                <ChipButton
                  testID="inspector-export"
                  label="Save as .ics"
                  tone="neutral"
                  accessibilityLabel="Save as an .ics file to send to someone"
                  onPress={() => onExport(initialItem)}
                />
              </View>
            ) : null}
          </ScrollView>

          {/* Footer Actions */}
          <View style={[styles.footer, { borderTopColor: tokens.border }]}>
            {!isNew && !readOnly ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => onDelete(draft)}
                style={[
                  styles.deleteBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: tokens.coralSoft,
                    borderColor: tokens.coral,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.deleteBtnText,
                    { fontFamily: typography.uiFont, color: tokens.coralText },
                  ]}
                >
                  Delete
                </Text>
              </Pressable>
            ) : (
              <View />
            )}

            <View style={styles.footerRight}>
              <Pressable
                testID="inspector-cancel"
                accessibilityRole="button"
                onPress={onClose}
                style={[
                  styles.cancelBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  { borderColor: tokens.border },
                ]}
              >
                <Text
                  style={[
                    styles.cancelBtnText,
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.textSecondary,
                    },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>

              {!readOnly && (
              <Pressable
                accessibilityRole="button"
                onPress={handleSave}
                style={({ pressed }) => [
                  styles.saveBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  { backgroundColor: tokens.gold },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text
                  style={[
                    styles.saveBtnText,
                    { fontFamily: typography.uiFont, color: tokens.sky },
                  ]}
                >
                  {isNew ? 'Create Item' : 'Save Changes'}
                </Text>
              </Pressable>
              )}
            </View>
          </View>
        </View>
        {layer.isTop ? <SheetToastDock sheetWidthPx={430} /> : null}
      </Backdrop>
    </LayerModal>
  );
}

const styles = StyleSheet.create({
  shareRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 7, 16, 0.56)',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  panel: {
    width: '100%',
    maxWidth: 430,
    height: '100%',
    borderLeftWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sparkle: {
    fontSize: 15,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  recurringTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  recurringTagText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 12,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 18,
    gap: 16,
    paddingBottom: 32,
  },
  fieldGroup: {
    gap: 7,
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  subLabel: {
    fontSize: 11,
    marginBottom: 4,
  },
  segmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  segmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  segmentText: {
    fontSize: 12,
  },
  textInput: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  textArea: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  dateTimeGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  validationHint: {
    fontSize: 11.5,
    marginTop: 4,
  },
  dateCol: {
    flex: 1.4,
  },
  timeCol: {
    flex: 1,
  },
  buffersCard: {
    gap: 6,
  },
  bufferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  bufferLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bufferDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  bufferLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  stepperGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  stepText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  bufferValue: {
    width: 40,
    textAlign: 'center',
    fontSize: 12.5,
    fontWeight: '600',
  },
  checklistBox: {
    gap: 6,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  checkHit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  checkbox: {
    width: 15,
    height: 15,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    fontSize: 10,
    fontWeight: '700',
  },
  checkLabel: {
    fontSize: 13,
    flex: 1,
  },
  completedText: {
    textDecorationLine: 'line-through',
  },
  removeCheckBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  removeCheckText: {
    fontSize: 11,
  },
  addCheckRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  addCheckInput: {
    flex: 1,
  },
  addCheckBtn: {
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCheckBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  lockBanner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  lockBannerText: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '500',
  },
  readOnlyFields: {
    gap: 16,
  },
  calendarName: {
    fontSize: 14,
    fontWeight: '600',
  },
  tzCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  tzCardText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  tzHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  metaFooterRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  swatchGroup: {
    gap: 6,
  },
  swatchRow: {
    flexDirection: 'row',
    gap: 8,
  },
  swatch: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
  },
  completeToggle: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  completeToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  deleteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  deleteBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9,
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  tzPickerBlock: {
    marginTop: 8,
    gap: 6,
  },
  tzPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tzChipBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  tzChipText: {
    fontSize: 11.5,
  },
  tzPreviewBox: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  tzPreviewText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
});
