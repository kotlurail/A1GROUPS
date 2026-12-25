import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

type ScheduleItem = { date: string; client: string; slot?: string; status?: string };
const DAY_NAMES   = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function daysInMonth(year: number, month: number)  { return new Date(year, month + 1, 0).getDate(); }
function firstDayOfMonth(year: number, month: number) { return new Date(year, month, 1).getDay(); }
function toDateStr(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function fmtMoney(n: number) { return '₹' + n.toLocaleString('en-IN'); }
export function Calendar({
  year, month, bookings, selectedDate, onSelectDate, onPrev, onNext, decor = false,
}: {
  year: number; month: number; bookings: ScheduleItem[];
  selectedDate: string | null; onSelectDate: (d: string | null) => void;
  decor?: boolean; onPrev: () => void; onNext: () => void;
}) {
  const totalDays = daysInMonth(year, month);
  const startDay  = firstDayOfMonth(year, month);

  // Group bookings by date
  const bookingMap: Record<string, ScheduleItem[]> = {};
  bookings.forEach(b => {
    if (!bookingMap[b.date]) bookingMap[b.date] = [];
    bookingMap[b.date].push(b);
  });

  const cells: (number | null)[] = [
    ...Array(startDay).fill(null),
    ...Array.from({ length: totalDays }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const todayStr = toDateStr(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

  const slotColor = (b: ScheduleItem) =>
    b.status === 'cancelled' ? '#bdc3c7' :
    b.slot === 'morning' ? '#2980b9' : b.slot === 'evening' ? '#8e44ad' : '#08756F';

  return (
    <View style={cal.container}>
      <View style={cal.header}>
        <TouchableOpacity onPress={onPrev} style={cal.navBtn}><Text style={cal.navText}>{'<'}</Text></TouchableOpacity>
        <Text style={cal.monthTitle}>{MONTH_NAMES[month]} {year}</Text>
        <TouchableOpacity onPress={onNext} style={cal.navBtn}><Text style={cal.navText}>{'>'}</Text></TouchableOpacity>
      </View>

      <View style={cal.row}>
        {DAY_NAMES.map(d => <Text key={d} style={cal.dayName}>{d}</Text>)}
      </View>

      {Array.from({ length: cells.length / 7 }, (_, row) => (
        <View key={row} style={cal.row}>
          {cells.slice(row * 7, row * 7 + 7).map((day, col) => {
            if (!day) return <View key={col} style={cal.cell} />;
            const dateStr      = toDateStr(year, month, day);
            const dayBookings  = bookingMap[dateStr] ?? [];
            const isSelected   = dateStr === selectedDate;
            const isToday      = dateStr === todayStr;
            return (
              <TouchableOpacity
                key={col}
                style={[cal.cell, isSelected && cal.selectedCell, isToday && !isSelected && cal.todayCell]}
                onPress={() => onSelectDate(isSelected ? null : dateStr)}
                activeOpacity={0.7}
              >
                <Text style={[cal.dayNum, isSelected && cal.selectedDayNum, isToday && !isSelected && cal.todayDayNum]}>
                  {day}
                </Text>
                {dayBookings.map((b, i) => (
                  <View key={i} style={[cal.bookingBar, { backgroundColor: slotColor(b) + (isSelected ? 'cc' : '') }]}>
                    <Text style={cal.bookingBarTxt} numberOfLines={1}>
                      {b.client.split(' ')[0]}
                    </Text>
                  </View>
                ))}
              </TouchableOpacity>
            );
          })}
        </View>
      ))}

      <View style={cal.legend}>
        <View style={cal.legendItem}><View style={[cal.legendDot, { backgroundColor: '#2980b9' }]} /><Text style={cal.legendText}>Morning</Text></View>
        <View style={cal.legendItem}><View style={[cal.legendDot, { backgroundColor: '#8e44ad' }]} /><Text style={cal.legendText}>Evening</Text></View>
        <View style={cal.legendItem}><View style={[cal.legendDot, { backgroundColor: decor ? '#08756F' : '#bdc3c7' }]} /><Text style={cal.legendText}>{decor ? 'Unspecified' : 'Cancelled'}</Text></View>
      </View>
    </View>
  );
}

// ── Year Overview ──────────────────────────────────────────────────────────────
export function YearOverview<T extends ScheduleItem>({
  amount, noun = "booking",
  year, bookings, onPrevYear, onNextYear, onSelectMonth,
}: {
  year: number; bookings: T[]; amount: (item: T) => number; noun?: string;
  onPrevYear: () => void; onNextYear: () => void;
  onSelectMonth: (month: number) => void;
}) {
  return (
    <View style={yov.container}>
      {/* Year selector */}
      <View style={yov.header}>
        <TouchableOpacity onPress={onPrevYear} style={yov.navBtn}>
          <Text style={yov.navTxt}>{'<'}</Text>
        </TouchableOpacity>
        <Text style={yov.yearTitle}>{year}  —  Year Overview</Text>
        <TouchableOpacity onPress={onNextYear} style={yov.navBtn}>
          <Text style={yov.navTxt}>{'>'}</Text>
        </TouchableOpacity>
      </View>

      {/* 3 × 4 month grid */}
      <View style={yov.grid}>
        {MONTH_NAMES.map((mName, mIdx) => {
          const mb        = bookings.filter(b => {
            const d = new Date(b.date + 'T00:00:00');
            return d.getFullYear() === year && d.getMonth() === mIdx;
          });
          const total     = mb.length;
          const morning   = mb.filter(b => b.slot === 'morning' && b.status !== 'cancelled').length;
          const evening   = mb.filter(b => b.slot === 'evening' && b.status !== 'cancelled').length;
          const cancelled = mb.filter(b => b.status === 'cancelled').length;
          const revenue   = mb.filter(b => b.status !== 'cancelled').reduce((s, b) => s + amount(b), 0);

          return (
            <TouchableOpacity
              key={mIdx}
              style={[yov.card, total > 0 && yov.cardActive]}
              onPress={() => onSelectMonth(mIdx)}
              activeOpacity={0.75}
            >
              <Text style={[yov.mName, total > 0 && yov.mNameActive]}>{mName.slice(0, 3)}</Text>

              {total > 0 ? (
                <>
                  <View style={yov.badge}>
                    <Text style={yov.badgeTxt}>{total} {noun}{total > 1 ? 's' : ''}</Text>
                  </View>
                  <View style={yov.slotRow}>
                    {morning > 0 && (
                      <View style={[yov.slotChip, { backgroundColor: '#2980b922' }]}>
                        <Text style={[yov.slotTxt, { color: '#2980b9' }]}>🌅 {morning}</Text>
                      </View>
                    )}
                    {evening > 0 && (
                      <View style={[yov.slotChip, { backgroundColor: '#8e44ad22' }]}>
                        <Text style={[yov.slotTxt, { color: '#8e44ad' }]}>🌆 {evening}</Text>
                      </View>
                    )}
                    {cancelled > 0 && (
                      <View style={[yov.slotChip, { backgroundColor: '#e74c3c18' }]}>
                        <Text style={[yov.slotTxt, { color: '#e74c3c' }]}>✕ {cancelled}</Text>
                      </View>
                    )}
                  </View>
                  {revenue > 0 && (
                    <Text style={yov.revenue}>{fmtMoney(revenue)}</Text>
                  )}
                </>
              ) : (
                <Text style={yov.empty}>No {noun}s</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const cal = StyleSheet.create({
  container:      { backgroundColor: '#FFFFFF', margin: 16, borderRadius: 20, padding: 14, elevation: 2, borderWidth: 1, borderColor: '#DDE6EC', shadowColor: '#102B43', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10 },
  header:         { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  navBtn:         { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(8,117,111,0.1)', alignItems: 'center', justifyContent: 'center' },
  navText:        { fontSize: 18, color: '#08756F', fontFamily: 'ManropeBold' },
  monthTitle:     { fontSize: 17, fontFamily: 'ManropeExtraBold', color: '#12283E', letterSpacing: -0.2 },
  row:            { flexDirection: 'row' },
  dayName:        { flex: 1, textAlign: 'center', fontSize: 10, fontFamily: 'ManropeBold', color: '#607487', paddingVertical: 4 },
  cell:           { flex: 1, alignItems: 'stretch', paddingVertical: 4, paddingHorizontal: 1, minHeight: 62 },
  selectedCell:   { backgroundColor: 'rgba(8,117,111,0.1)', borderRadius: 10 },
  todayCell:      { borderWidth: 1.5, borderColor: '#08756F', borderRadius: 10 },
  dayNum:         { fontSize: 11, color: '#12283E', fontFamily: 'ManropeSemiBold', textAlign: 'center', marginBottom: 2 },
  selectedDayNum: { color: '#08756F', fontFamily: 'ManropeExtraBold' },
  todayDayNum:    { color: '#08756F', fontFamily: 'ManropeExtraBold' },
  bookingBar:     { borderRadius: 3, paddingHorizontal: 3, paddingVertical: 2, marginBottom: 2 },
  bookingBarTxt:  { fontSize: 8, color: '#fff', fontFamily: 'ManropeBold' },
  legend:         { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 10 },
  legendItem:     { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot:      { width: 8, height: 8, borderRadius: 4 },
  legendText:     { fontSize: 10, color: '#566B7D', fontFamily: 'ManropeSemiBold' },
});

const yov = StyleSheet.create({
  container: { backgroundColor: '#FFFFFF', marginHorizontal: 16, marginBottom: 16, borderRadius: 20, padding: 16, elevation: 2, borderWidth: 1, borderColor: '#DDE6EC', shadowColor: '#102B43', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10 },
  header:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  navBtn:    { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(8,117,111,0.1)', alignItems: 'center', justifyContent: 'center' },
  navTxt:    { fontSize: 16, color: '#08756F', fontFamily: 'ManropeExtraBold' },
  yearTitle: { fontSize: 15, fontFamily: 'ManropeExtraBold', color: '#12283E', letterSpacing: -0.2 },
  grid:      { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  card:      { width: '31%', backgroundColor: '#F6F9FB', borderRadius: 14, padding: 10, alignItems: 'center', minHeight: 88, justifyContent: 'center' },
  cardActive:{ backgroundColor: 'rgba(8,117,111,0.08)', borderWidth: 1.5, borderColor: 'rgba(8,117,111,0.25)' },
  mName:     { fontSize: 13, fontFamily: 'ManropeBold', color: '#607487', marginBottom: 6 },
  mNameActive:{ color: '#08756F' },
  badge:     { backgroundColor: '#08756F', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 6 },
  badgeTxt:  { fontSize: 10, color: '#fff', fontFamily: 'ManropeExtraBold' },
  slotRow:   { flexDirection: 'row', flexWrap: 'wrap', gap: 4, justifyContent: 'center', marginBottom: 5 },
  slotChip:  { borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2 },
  slotTxt:   { fontSize: 9, fontFamily: 'ManropeBold' },
  revenue:   { fontSize: 10, fontFamily: 'ManropeBold', color: '#27ae60' },
  empty:     { fontSize: 10, color: '#C5C0E0', fontFamily: 'ManropeSemiBold', marginTop: 4 },
});
