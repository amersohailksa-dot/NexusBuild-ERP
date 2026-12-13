import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase/config';
import { useAuth } from './AuthContext';
import { DateFormatSettings, ErpDateFormat } from '../types/erp';
import {
  DEFAULT_ERP_DATE_FORMAT,
  getDateFormatMeta,
  isValidErpDateFormat,
  readCachedDateFormat,
  setActiveDateFormat,
  DateFormatOptionMeta,
} from '../utils/formatters';
import { saveDateFormatSettings } from '../services/erpService';

interface DateFormatContextValue {
  dateFormat: ErpDateFormat;
  dateFormatMeta: DateFormatOptionMeta;
  dateFormatMetaDoc: DateFormatSettings | null;
  savingDateFormat: boolean;
  updateDateFormat: (nextFormat: ErpDateFormat) => Promise<void>;
}

const DateFormatContext = createContext<DateFormatContextValue | null>(null);

export const DateFormatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile, isSuperAdmin, actorInfo } = useAuth();
  const [dateFormat, setDateFormat] = useState<ErpDateFormat>(() => {
    const initial = readCachedDateFormat();
    setActiveDateFormat(initial);
    return initial;
  });
  const [dateFormatMetaDoc, setDateFormatMetaDoc] = useState<DateFormatSettings | null>(null);
  const [savingDateFormat, setSavingDateFormat] = useState<boolean>(false);

  useEffect(() => {
    if (!firebaseUser || !profile?.isActive) {
      setDateFormatMetaDoc(null);
      return;
    }

    const ref = doc(db, 'systemSettings', 'dateFormat');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Omit<DateFormatSettings, 'id'>;
          if (isValidErpDateFormat(data.dateFormat)) {
            setActiveDateFormat(data.dateFormat);
            setDateFormat(data.dateFormat);
            setDateFormatMetaDoc({ id: snap.id, ...data });
            return;
          }
        }
        // Default globally to DD-MMM-YYYY when no custom format has been saved yet
        setActiveDateFormat(DEFAULT_ERP_DATE_FORMAT);
        setDateFormat(DEFAULT_ERP_DATE_FORMAT);
        setDateFormatMetaDoc(null);
      },
      () => {
        // Keep current cached/default format on listener error
      }
    );

    return () => unsub();
  }, [firebaseUser, profile?.isActive]);

  const updateDateFormat = useCallback(
    async (nextFormat: ErpDateFormat) => {
      if (!isSuperAdmin) {
        throw new Error('Only SuperAdmin can change the global date display format.');
      }
      if (!isValidErpDateFormat(nextFormat)) {
        throw new Error('Unsupported date format selected.');
      }
      const actor =
        actorInfo ||
        (profile
          ? { uid: profile.uid, displayName: profile.displayName, email: profile.email }
          : null);
      if (!actor) {
        throw new Error('Authenticated SuperAdmin session required.');
      }

      const previous = dateFormat;
      setSavingDateFormat(true);
      try {
        await saveDateFormatSettings(actor, nextFormat, previous);
        setActiveDateFormat(nextFormat);
        setDateFormat(nextFormat);
      } finally {
        setSavingDateFormat(false);
      }
    },
    [isSuperAdmin, actorInfo, profile, dateFormat]
  );

  return (
    <DateFormatContext.Provider
      value={{
        dateFormat,
        dateFormatMeta: getDateFormatMeta(dateFormat),
        dateFormatMetaDoc,
        savingDateFormat,
        updateDateFormat,
      }}
    >
      {children}
    </DateFormatContext.Provider>
  );
};

export function useDateFormat(): DateFormatContextValue {
  const ctx = useContext(DateFormatContext);
  if (!ctx) {
    const fallback = DEFAULT_ERP_DATE_FORMAT;
    return {
      dateFormat: fallback,
      dateFormatMeta: getDateFormatMeta(fallback),
      dateFormatMetaDoc: null,
      savingDateFormat: false,
      updateDateFormat: async () => {
        throw new Error('DateFormatProvider is not mounted.');
      },
    };
  }
  return ctx;
}
