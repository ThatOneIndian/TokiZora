import React from 'react';
import { AskDialog } from './AskDialog';

export interface RestoreQuestion {
  /** What is in the backup and that the current calendar is kept first. */
  text: string;
  onRestore: () => Promise<unknown>;
}

/** Asks before a backup replaces the whole calendar. */
export function RestoreDialog({
  question,
  onClose,
}: {
  question: RestoreQuestion | null;
  onClose: () => void;
}): React.ReactElement {
  return (
    <AskDialog
      testID="restore-dialog"
      question={
        question && {
          title: 'Replace your calendar with this backup?',
          text: question.text,
          answers: [{ label: 'Restore', onPress: question.onRestore }],
        }
      }
      onClose={onClose}
    />
  );
}
