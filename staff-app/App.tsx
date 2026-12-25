import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, Easing, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

type Staff = { id: string; name: string; staffId: string; kitchenId: number; active: boolean };
type OrderItem = { id: string; name: string; quantity: number; kitchenId: number; status?: string };
type Order = { id: string; number: number; studentId?: string; payment?: string; status: string; items: OrderItem[] };
type OpenTicketItem = { id: string; name: string; quantity: number; status: string; preparedAt?: string | null };
type OpenTicket = { id: string; orderId: string; orderNumber: number; studentId: string; status: string; payment: string; createdAt: string; estimatedReadyAt?: string | null; pickupAt?: string | null; note?: string; canHandOver?: boolean; items: OpenTicketItem[] };
type ScanBanner = { kind: 'success' | 'info' | 'error'; title: string; detail: string; meta?: string; note?: string };
type StaffWorkEntry = { orderId: string; orderNumber: number; itemId: string; itemName: string; quantity: number; preparedAt: string; kitchenId: number };
type WorkCounts = { orders: number; dishes: number; quantity: number };
type StaffStats = { today: WorkCounts & { recent: StaffWorkEntry[] }; allTime: WorkCounts };
type StaffSession = { token: string; staff: Staff; stats?: StaffStats };
type ThemePack = { id: string; name: string; primary: string; accent: string };
type BrandSettings = { name: string; theme: string; logo: string; packs?: ThemePack[] };

const STAFF_SESSION_KEY = 'campus-canteen.staff-session.v1';
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const API = expoHost ? 'http://' + expoHost + ':3001' : (process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'android' ? 'http://10.0.2.2:3001' : 'http://localhost:3001'));
const kitchenLabels: Record<number, string> = { 1: 'South Indian', 2: 'Chinese', 3: 'Snacks', 4: 'Beverages' };
const kitchenLabel = (id: number) => kitchenLabels[id] || 'Kitchen ' + id;
const sampleAccounts = [
  ['STF101', '1111', 'South Indian'],
  ['STF102', '2222', 'Chinese'],
  ['STF103', '3333', 'Snacks'],
  ['STF104', '4444', 'Beverages']
] as const;
function clockTime(value?: string) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function waitingLabel(value?: string) {
  if (!value) return '';
  const t = new Date(value).getTime();
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.floor((Date.now() - t) / 60000));
  return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}
function ticketStatusLabel(status: string) { return status === 'Prepared' ? 'Ready for pickup' : status; }
function itemStatusLabel(status?: string) { return status === 'Prepared' ? 'Ready' : status === 'Collected' ? 'Picked up' : 'Waiting'; }
function withAlpha(hex: string, alpha: number) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}
function emptyStats(): StaffStats {
  return { today: { orders: 0, dishes: 0, quantity: 0, recent: [] }, allTime: { orders: 0, dishes: 0, quantity: 0 } };
}
class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function api<T>(route: string, method = 'GET', data?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let response;
  try {
    response = await fetch(API + '/api/' + route, { method, headers, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
  } catch {
    throw new ApiError('Cannot reach the canteen server. Check the connection and try again.', 0);
  }
  let result: any = null;
  try { result = await response.json(); } catch {}
  if (!response.ok) throw new ApiError(result?.error || 'Unable to complete request', response.status);
  return result as T;
}
function readableOn(hex: string) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 145 ? '#171717' : '#ffffff';
}
type ThemePackColors = { forest: string; accent: string; bg: string };
const brandColors: Record<string, ThemePackColors> = {
  forest: { forest: '#183c32', accent: '#d9f28a', bg: '#f5f6f1' },
  ocean: { forest: '#16466a', accent: '#a6e7f5', bg: '#f1f6fa' },
  plum: { forest: '#57345e', accent: '#efd1f7', bg: '#f7f2f8' },
  terracotta: { forest: '#743d2c', accent: '#ffd3a6', bg: '#faf4ef' },
  mono: { forest: '#242424', accent: '#e5e5e5', bg: '#f5f5f5' },
  spring: { forest: '#41633c', accent: '#f6c5db', bg: '#f4f8ef' },
  summer: { forest: '#146477', accent: '#ffe18a', bg: '#eff9fa' },
  autumn: { forest: '#804323', accent: '#f8bc70', bg: '#fbf4eb' },
  winter: { forest: '#344b75', accent: '#c9e7ff', bg: '#f1f5fb' }
};
const defaultBrand: BrandSettings = { name: 'Campus Canteen', theme: 'forest', logo: '' };
const BrandContext = React.createContext<BrandSettings>(defaultBrand);
function useBrand() {
  const brand = React.useContext(BrandContext);
  const systemScheme: 'light' | 'dark' = useColorScheme() === 'dark' ? 'dark' : 'light';
  const pack = brand.packs?.find(p => p.id === brand.theme);
  const palette: ThemePackColors = pack ? { forest: pack.primary, accent: pack.accent, bg: '#f5f6f1' } : brandColors[brand.theme] || brandColors.forest;
  const colors = { ...palette, bg: systemScheme === 'dark' ? '#16181c' : palette.bg };
  const styles = useMemo(() => makeBrandStyles(colors, systemScheme === 'dark'), [colors.forest, colors.accent, colors.bg, systemScheme]);
  return { ...brand, mode: systemScheme, colors, styles };
}
function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}
function Action({ title, onPress, disabled = false }: { title: string; onPress: () => void; disabled?: boolean }) {
  const { styles } = useBrand();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.action, disabled && styles.disabled]}><Text style={styles.actionText}>{title}</Text></Pressable>;
}
function ScanGuides({ reduced }: { reduced: boolean }) {
  const { styles } = useBrand();
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { sweep.setValue(0.5); return; }
    sweep.setValue(0);
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(sweep, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(sweep, { toValue: 0, duration: 1800, easing: Easing.inOut(Easing.sin), useNativeDriver: true })
    ]));
    animation.start();
    return () => animation.stop();
  }, [reduced, sweep]);
  return <View pointerEvents="none" style={styles.scanOverlay}><View style={styles.scanTarget}>
    <View style={[styles.targetCorner, styles.targetTL]} /><View style={[styles.targetCorner, styles.targetTR]} />
    <View style={[styles.targetCorner, styles.targetBL]} /><View style={[styles.targetCorner, styles.targetBR]} />
    <Animated.View style={[styles.targetGlow, { transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [0, 184] }) }] }]}>
      <View style={styles.targetLine} />
    </Animated.View>
  </View></View>;
}
function StaffScanner({ session, onStatsRefresh, onSessionExpired }: { session: StaffSession; onStatsRefresh: () => void; onSessionExpired: (message: string) => void }) {
  const { styles, mode, colors } = useBrand();
  const reducedMotion = useReducedMotion();
  const [permission, requestPermission] = useCameraPermissions();
  const [banner, setBanner] = useState<ScanBanner | null>(null);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(true);
  const locked = useRef(false);
  const rearmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (rearmTimer.current) clearTimeout(rearmTimer.current); }, []);
  function scheduleRearm(delay: number) {
    if (rearmTimer.current) clearTimeout(rearmTimer.current);
    rearmTimer.current = setTimeout(() => { locked.current = false; setBanner(null); setArmed(true); }, delay);
  }
  async function scan(result: BarcodeScanningResult) {
    if (!armed || locked.current || busy) return;
    locked.current = true; setArmed(false); setBusy(true); setBanner(null);
    let delay = 2400;
    try {
      const code = result.data.trim();
      const pickupMatch = /^canteen-pickup:([0-9a-f-]{36})$/i.exec(code);
      if (pickupMatch) {
        const orderId = pickupMatch[1];
        const order = await api<Order>('orders/' + orderId, 'GET', undefined, session.token);
        if (order.status === 'Closed') throw new Error('This order closed at the end of the day.');
        if (order.payment !== 'Paid') throw new Error('Payment is pending. Ask the student to pay online in the app or confirm cash at the billing counter.');
        if (order.status === 'Collected') {
          setBanner({ kind: 'info', title: 'Order #' + order.number, detail: order.studentId || orderId, meta: 'Already collected', note: 'No changes made.' });
          delay = 1900;
          return;
        }
        const pending = order.items.filter(i => i.status !== 'Prepared' && i.status !== 'Collected');
        if (pending.length) throw new Error('Not ready yet: ' + pending.map(i => i.quantity + ' × ' + i.name).join(', ') + '.');
        const quantity = order.items.reduce((n, i) => n + i.quantity, 0);
        const confirmed = await new Promise<boolean>(resolve => {
          Alert.alert(
            'Confirm pickup',
            'Hand over Order #' + order.number + ' to ' + (order.studentId || 'this student') + '?\n\n' + quantity + (quantity === 1 ? ' item' : ' items') + ' · Payment Paid',
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Confirm pickup', onPress: () => resolve(true) }
            ],
            { cancelable: false }
          );
        });
        if (!confirmed) {
          setBanner({ kind: 'info', title: 'Pickup not confirmed', detail: 'Order #' + order.number + ' is still open.', meta: 'Not marked collected', note: 'Camera stays live — scan the next QR.' });
          delay = 1900;
          return;
        }
        setBanner({ kind: 'info', title: 'Marking Order #' + order.number + ' collected…', detail: (order.studentId || 'Student') + ' · Payment Paid', meta: 'Confirming pickup' });
        const updated = await api<Order>('staff/orders/' + orderId + '/collect', 'POST', undefined, session.token);
        setBanner({ kind: 'success', title: 'Order #' + updated.number + ' handed over', detail: (updated.studentId || 'Student') + ' · ' + quantity + (quantity === 1 ? ' item' : ' items'), meta: 'Marked collected · Payment Paid', note: 'Student app updated.' });
        delay = 2200;
        onStatsRefresh();
        return;
      }
      const match = /^canteen-ready:([0-9a-f-]{36}):([^:]+)$/i.exec(code);
      if (!match) throw new Error('Not a canteen QR. Scan a dish QR on the ticket or a student pickup QR.');
      const orderId = match[1], itemId = decodeURIComponent(match[2]);
      const order = await api<Order>('orders/' + orderId, 'GET', undefined, session.token);
      const scanned = order.items.find(i => i.id === itemId);
      if (!scanned) throw new Error('That dish is not part of this order.');
      if (scanned.kitchenId !== session.staff.kitchenId) throw new Error('This dish belongs to ' + kitchenLabel(scanned.kitchenId) + '. You are assigned to ' + kitchenLabel(session.staff.kitchenId) + '.');
      if (scanned.status === 'Collected') throw new Error('That dish has already been picked up.');
      if (scanned.status === 'Prepared') {
        setBanner({ kind: 'info', title: 'Order #' + order.number, detail: scanned.quantity + ' × ' + scanned.name, meta: kitchenLabel(scanned.kitchenId) + ' kitchen · ' + order.status, note: 'Already ready — not counted again.' });
        delay = 1900;
        return;
      }
      const updated = await api<Order>('orders/' + orderId + '/items/' + encodeURIComponent(itemId) + '/prepare', 'POST', undefined, session.token);
      const item = updated.items.find(i => i.id === itemId) || scanned;
      setBanner({ kind: 'success', title: 'Order #' + updated.number, detail: item.quantity + ' × ' + item.name, meta: kitchenLabel(item.kitchenId) + ' kitchen · ' + updated.status, note: 'Marked ready. The student will be notified.' });
      delay = 1900;
      onStatsRefresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onSessionExpired(e.message || 'Your staff session ended. Sign in again.'); return; }
      setBanner({ kind: 'error', title: 'Scan not completed', detail: e instanceof Error ? e.message : 'Could not complete this scan.' });
      delay = 2800;
    } finally {
      setBusy(false);
      scheduleRearm(delay);
    }
  }
  if (!permission?.granted) return <View style={styles.resultCard}>
    <Text style={styles.sub}>Camera access is needed to scan dish and student pickup QRs. Once allowed, the scanner stays live while this screen is open.</Text>
    {banner?.kind === 'error' && <Text style={styles.error}>{banner.detail}</Text>}
    <Action title="Allow camera" onPress={() => { requestPermission().catch(() => setBanner({ kind: 'error', title: 'Camera unavailable', detail: 'Camera permission is unavailable.' })); }} />
  </View>;
  return <View style={styles.scannerCard}>
    <View style={styles.cameraFrame}>
      <CameraView style={styles.camera} facing="back" zoom={0} ratio="4:3" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={armed && !busy ? scan : undefined} />
      <ScanGuides reduced={reducedMotion} />
      {busy && <View pointerEvents="none" style={styles.scanBusy}><ActivityIndicator color={mode === 'dark' ? colors.accent : colors.forest} /></View>}
      {banner && <View pointerEvents="none" style={[styles.scanBanner, { backgroundColor: banner.kind === 'error' ? '#a3332b' : withAlpha(colors.forest, 0.95), borderColor: banner.kind === 'error' ? '#ffb4a8' : colors.accent }]}>
        <Text style={styles.scanBannerTitle}>{banner.title}</Text>
        <Text style={styles.scanBannerDetail}>{banner.detail}</Text>
        {!!banner.meta && <Text style={styles.scanBannerMeta}>{banner.meta}</Text>}
        {!!banner.note && <Text style={styles.scanBannerNote}>{banner.note}</Text>}
      </View>}
    </View>
    <Text style={styles.note}>{banner ? 'Camera stays live — the next QR will be accepted automatically.' : 'Scan a dish QR to mark it ready, or scan a student pickup QR to confirm and hand over a paid, ready order.'}</Text>
  </View>;
}
function StaffGate({ initialSession, refreshBrand }: { initialSession: StaffSession | null; refreshBrand: () => Promise<void> }) {
  const { name, logo, colors, styles, mode } = useBrand();
  const [session, setSession] = useState<StaffSession | null>(initialSession);
  const [entryId, setEntryId] = useState('');
  const [pin, setPin] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [tickets, setTickets] = useState<OpenTicket[]>([]);
  const [ticketsError, setTicketsError] = useState('');
  const [handOverId, setHandOverId] = useState('');
  const [ticketActionError, setTicketActionError] = useState('');
  const sessionToken = session?.token || '';
  const persist = useCallback((next: StaffSession | null) => {
    setSession(next);
    if (next) AsyncStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(next)).catch(() => {});
    else AsyncStorage.removeItem(STAFF_SESSION_KEY).catch(() => {});
  }, []);
  const clearSession = useCallback((message = '') => { persist(null); setLoginError(message); setPin(''); setTickets([]); setTicketsError(''); setTicketActionError(''); setHandOverId(''); }, [persist]);
  const refreshMe = useCallback(async (token: string) => {
    try {
      const result = await api<{ staff: Staff; stats: StaffStats }>('staff/me', 'GET', undefined, token);
      setSession(current => {
        if (!current || current.token !== token) return current;
        const next = { ...current, staff: result.staff, stats: result.stats };
        AsyncStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(next)).catch(() => {});
        return next;
      });
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) clearSession(e.message || 'Your staff session ended. Sign in again.');
    }
  }, [clearSession]);
  const refreshTickets = useCallback(async (token: string) => {
    try {
      const result = await api<{ tickets: OpenTicket[] }>('staff/tickets', 'GET', undefined, token);
      setTickets(result.tickets);
      setTicketsError('');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) clearSession(e.message || 'Your staff session ended. Sign in again.');
      else setTicketsError(e instanceof Error ? e.message : 'Could not load open tickets.');
    }
  }, [clearSession]);
  useEffect(() => {
    if (!sessionToken) return;
    refreshMe(sessionToken);
    refreshTickets(sessionToken);
    const timer = setInterval(() => { refreshMe(sessionToken); refreshTickets(sessionToken); }, 15000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') { refreshMe(sessionToken); refreshTickets(sessionToken); } });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [sessionToken, refreshMe, refreshTickets]);
  async function login() {
    if (!entryId.trim() || !pin.trim() || loginBusy) return;
    setLoginBusy(true); setLoginError('');
    try {
      const result = await api<{ token: string; staff: Staff; stats: StaffStats }>('staff/login', 'POST', { staffId: entryId.trim(), pin: pin.trim() });
      persist({ token: result.token, staff: result.staff, stats: result.stats });
      setPin('');
    } catch (e) { setLoginError(e instanceof Error ? e.message : 'Could not sign in.'); }
    finally { setLoginBusy(false); }
  }
  async function logout() {
    const token = session?.token;
    persist(null); setLoginError(''); setEntryId(''); setPin(''); setTickets([]); setTicketsError('');
    if (token) api('staff/logout', 'POST', undefined, token).catch(() => {});
  }
  async function pullRefresh() {
    if (!session || refreshing) return;
    setRefreshing(true);
    try { await Promise.all([refreshMe(session.token), refreshTickets(session.token), refreshBrand().catch(() => {})]); }
    finally { setRefreshing(false); }
  }
  async function handOver(orderId: string) {
    if (!session || handOverId) return;
    setHandOverId(orderId); setTicketActionError('');
    try {
      await api<Order>('staff/orders/' + orderId + '/collect', 'POST', undefined, session.token);
      await Promise.all([refreshMe(session.token), refreshTickets(session.token)]);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) clearSession(e.message || 'Your staff session ended. Sign in again.');
      else setTicketActionError(e instanceof Error ? e.message : 'Could not hand over the order.');
    } finally { setHandOverId(''); }
  }
  function confirmHandOver(ticket: OpenTicket) {
    if (handOverId) return;
    Alert.alert(
      'Confirm pickup',
      'Hand over Order #' + ticket.orderNumber + ' to ' + (ticket.studentId || 'this student') + '?\n\nThis marks the paid order as collected.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm pickup', onPress: () => { void handOver(ticket.orderId); } }
      ],
      { cancelable: true }
    );
  }
  if (!session) return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}><StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.login} keyboardShouldPersistTaps="handled">
        <View style={[styles.brandMark, { backgroundColor: colors.accent }]}>{logo ? <Image source={{ uri: logo }} style={styles.brandLogo} resizeMode="contain" /> : <Text style={styles.brandEmoji}>🍽️</Text>}</View>
        <Text style={styles.eyebrow}>{name.toUpperCase()}</Text>
        <Text style={styles.loginTitle}>Staff scanner</Text>
        <Text style={styles.sub}>Sign in to mark kitchen dishes ready and hand over paid orders.</Text>
        <Text style={styles.label}>Staff ID</Text>
        <TextInput value={entryId} onChangeText={setEntryId} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. STF101" placeholderTextColor="#89988e" style={styles.input} maxLength={20} />
        <Text style={styles.label}>PIN</Text>
        <TextInput value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="4 to 6 digit PIN" placeholderTextColor="#89988e" style={styles.input} onSubmitEditing={login} />
        {loginError ? <Text style={styles.error}>{loginError}</Text> : null}
        <Action title={loginBusy ? 'Signing in…' : 'Sign in'} disabled={!entryId.trim() || !pin.trim() || loginBusy} onPress={login} />
        <View style={styles.demoBox}>
          <Text style={styles.demoTitle}>Demo staff accounts</Text>
          {sampleAccounts.map(([id, demoPin, kitchen]) => <Text key={id} style={styles.demoLine}>{id} / {demoPin} · {kitchen}</Text>)}
          <Text style={styles.note}>Create, edit or deactivate staff accounts in the dashboard Settings. Any active staff account can hand over a paid, ready order.</Text>
        </View>
        <Text style={styles.note}>Server: {API}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
  const stats = session.stats || emptyStats();
  const today = stats.today;
  const allTime = stats.allTime;
  return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}><StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <View style={styles.header}>
      <View style={styles.brandHeader}>{logo ? <Image source={{ uri: logo }} style={styles.headerLogo } resizeMode="contain" /> : null}<View style={styles.flex}><Text style={styles.eyebrow}>{name.toUpperCase()}</Text><Text style={styles.title}>Staff scanner</Text></View></View>
      <Pressable accessibilityRole="button" onPress={logout} style={[styles.logoutButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}>
        <Text style={[styles.logoutText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Log out</Text>
      </Pressable>
    </View>
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullRefresh} tintColor={mode === 'dark' ? colors.accent : colors.forest} colors={[colors.forest]} />}>
      <View style={styles.profileCard}>
        <View style={[styles.avatar, { backgroundColor: colors.accent }]}><Text style={[styles.avatarText, { color: readableOn(colors.accent) }]}>{session.staff.name.split(' ').map(n => n[0]).join('').slice(0, 2)}</Text></View>
        <View style={styles.flex}>
          <Text style={styles.itemName}>{session.staff.name}</Text>
          <Text style={styles.sub}>{session.staff.staffId} · {kitchenLabel(session.staff.kitchenId)} kitchen</Text>
        </View>
      </View>
      <Text style={styles.note}>You can only mark ready dishes assigned to {kitchenLabel(session.staff.kitchenId)}. Any active staff account can scan a student pickup QR or tap Mark handed over for a paid, fully ready order.</Text>
      <StaffScanner session={session} onStatsRefresh={() => { refreshMe(session.token); refreshTickets(session.token); }} onSessionExpired={message => clearSession(message)} />
      <View style={styles.card}>
        <View style={styles.ticketBoardHead}>
          <View style={styles.flex}><Text style={styles.cardTitle}>Open kitchen tickets</Text><Text style={styles.note}>{kitchenLabel(session.staff.kitchenId)} · {tickets.length} open · today only</Text></View>
        </View>
        {!!ticketsError && <Text style={styles.error}>{ticketsError}</Text>}
        {!!ticketActionError && <Text style={styles.error}>{ticketActionError}</Text>}
        {tickets.length ? tickets.map(ticket => <View key={ticket.id} style={[styles.openTicket, { borderTopColor: mode === 'dark' ? '#3a3f48' : '#e5eae0' }]}>
          <View style={styles.openTicketHead}>
            <Text style={styles.recentTitle}>#{ticket.orderNumber} · Opened {clockTime(ticket.createdAt)} · waiting {waitingLabel(ticket.createdAt)}</Text>
            <View style={[styles.ticketBadge, { backgroundColor: ticket.status === 'Prepared' ? colors.accent : colors.forest }]}><Text style={[styles.ticketBadgeText, { color: readableOn(ticket.status === 'Prepared' ? colors.accent : colors.forest) }]}>{ticketStatusLabel(ticket.status)}</Text></View>
          </View>
          <Text style={styles.recentMeta}>Student {ticket.studentId}{ticket.pickupAt ? ' · Pickup ' + clockTime(ticket.pickupAt) : ''}{ticket.payment !== 'Paid' ? ' · Payment pending' : ''}</Text>
          {!!ticket.note && <Text style={styles.ticketNote}>Note: {ticket.note}</Text>}
          {ticket.items.map(item => <Text key={item.id} style={styles.ticketItemLine}>{item.quantity} × {item.name} · {itemStatusLabel(item.status)}</Text>)}
          {ticket.canHandOver && <Pressable accessibilityRole="button" disabled={!!handOverId} onPress={() => confirmHandOver(ticket)} style={[styles.handoverButton, { backgroundColor: colors.forest }, !!handOverId && styles.disabled]}>
            <Text style={[styles.handoverButtonText, { color: readableOn(colors.forest) }]}>{handOverId === ticket.orderId ? 'Marking collected…' : 'Mark handed over'}</Text>
          </Pressable>}
        </View>) : <Text style={styles.sub}>No open tickets for {kitchenLabel(session.staff.kitchenId)} right now.</Text>}
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your work today</Text>
        <View style={styles.statGrid}>
          <View style={styles.statCard}><Text style={[styles.statValue, { color: mode === 'dark' ? colors.accent : colors.forest }]}>{today.orders}</Text><Text style={styles.statLabel}>Orders worked</Text></View>
          <View style={styles.statCard}><Text style={[styles.statValue, { color: mode === 'dark' ? colors.accent : colors.forest }]}>{today.dishes}</Text><Text style={styles.statLabel}>Dishes ready</Text></View>
          <View style={styles.statCard}><Text style={[styles.statValue, { color: mode === 'dark' ? colors.accent : colors.forest }]}>{today.quantity}</Text><Text style={styles.statLabel}>Total quantity</Text></View>
        </View>
        <Text style={styles.note}>All time: {allTime.orders} orders · {allTime.dishes} dishes · {allTime.quantity} quantity</Text>
        <Text style={styles.note}>Counts update when you scan a dish QR. Compare with the billing system in the dashboard.</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Recent scans today</Text>
        {today.recent.length ? today.recent.map(entry => <View key={entry.itemId + entry.preparedAt} style={[styles.recentRow, { borderTopColor: mode === 'dark' ? '#3a3f48' : '#e5eae0' }]}>
          <View style={styles.flex}><Text style={styles.recentTitle}>Order #{entry.orderNumber} · {entry.quantity} × {entry.itemName}</Text><Text style={styles.recentMeta}>{clockTime(entry.preparedAt)} · {kitchenLabel(entry.kitchenId)}</Text></View>
          <Text style={styles.recentQty}>Ready</Text>
        </View>) : <Text style={styles.sub}>No scans yet today. Scan a dish QR on a kitchen ticket to record your work.</Text>}
      </View>
      <Text style={styles.note}>Server: {API}</Text>
    </ScrollView>
  </SafeAreaView>;
}
export default function App() {
  const systemScheme = useColorScheme();
  const [brand, setBrand] = useState<BrandSettings>(defaultBrand);
  const [initialSession, setInitialSession] = useState<StaffSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const refreshBrand = useCallback(async () => {
    const value = await api<BrandSettings>('settings');
    setBrand(value);
  }, []);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STAFF_SESSION_KEY).then(raw => {
      if (!active || !raw) return;
      try {
        const parsed = JSON.parse(raw) as Partial<StaffSession>;
        if (parsed && typeof parsed.token === 'string' && parsed.token && parsed.staff && typeof parsed.staff.id === 'string' && typeof parsed.staff.name === 'string' && typeof parsed.staff.staffId === 'string' && typeof parsed.staff.kitchenId === 'number') {
          setInitialSession({ token: parsed.token, staff: parsed.staff as Staff, stats: parsed.stats as StaffStats | undefined });
        }
      } catch {}
    }).catch(() => {}).finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    const update = () => api<BrandSettings>('settings').then(value => { if (active) setBrand(value); }).catch(() => {});
    update();
    const timer = setInterval(update, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  if (!loaded) return <View style={{ flex: 1, backgroundColor: systemScheme === 'dark' ? '#16181c' : '#f5f6f1' }} />;
  return <BrandContext.Provider value={brand}><StaffGate initialSession={initialSession} refreshBrand={refreshBrand} /></BrandContext.Provider>;
}
const baseStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f1', paddingTop: Platform.OS === 'android' ? 24 : 0 },
  flex: { flex: 1 },
  login: { flexGrow: 1, justifyContent: 'center', padding: 26, gap: 12 },
  brandMark: { width: 62, height: 62, borderRadius: 19, backgroundColor: '#d9f28a', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  brandEmoji: { fontSize: 30 },
  brandLogo: { width: 54, height: 54, borderRadius: 14 },
  eyebrow: { color: '#56735e', fontSize: 10, fontWeight: '800', letterSpacing: 1.8 },
  loginTitle: { color: '#21332c', fontSize: 34, fontWeight: '800', letterSpacing: -1.5, lineHeight: 39 },
  sub: { color: '#65736b', fontSize: 15, lineHeight: 22 },
  label: { color: '#21332c', fontSize: 14, fontWeight: '700', marginTop: 4 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dbe2d7', borderRadius: 12, paddingHorizontal: 15, paddingVertical: 12, fontSize: 15, color: '#21332c' },
  action: { backgroundColor: '#183c32', borderRadius: 12, padding: 15, alignItems: 'center', marginTop: 6 },
  actionText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  note: { color: '#65736b', fontSize: 12, lineHeight: 18 },
  error: { color: '#a3332b', fontSize: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, backgroundColor: '#fafbf7', borderBottomWidth: 1, borderBottomColor: '#dfe4db', gap: 12 },
  brandHeader: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerLogo: { width: 34, height: 34, borderRadius: 8 },
  title: { color: '#21332c', fontSize: 25, fontWeight: '800', letterSpacing: -0.8, marginTop: 2 },
  logoutButton: { borderWidth: 1, borderRadius: 11, paddingVertical: 9, paddingHorizontal: 12 },
  logoutText: { fontSize: 13, fontWeight: '700' },
  scroll: { padding: 16, gap: 14, paddingBottom: 30 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 16, padding: 14 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800' },
  itemName: { color: '#21332c', fontSize: 16, fontWeight: '700' },
  scannerCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 18, padding: 14, gap: 10 },
  cameraFrame: { width: '100%', aspectRatio: 3 / 4, maxHeight: 380, alignSelf: 'center', borderRadius: 18, overflow: 'hidden', backgroundColor: '#183c32' },
  camera: { flex: 1 },
  scanBusy: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.18)' },
  scanBanner: { position: 'absolute', left: 10, right: 10, bottom: 10, borderRadius: 12, borderWidth: 1, padding: 11, gap: 2 },
  scanBannerTitle: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  scanBannerDetail: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  scanBannerMeta: { color: '#e3ece5', fontSize: 12, fontWeight: '600' },
  scanBannerNote: { color: '#f2f8ec', fontSize: 12, lineHeight: 17 },
  scanOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  scanTarget: { width: 200, height: 200, borderRadius: 16, justifyContent: 'center' },
  targetCorner: { position: 'absolute', width: 32, height: 32, borderColor: '#d9f28a' },
  targetTL: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 14 },
  targetTR: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 14 },
  targetBL: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 14 },
  targetBR: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 14 },
  targetGlow: { position: 'absolute', top: 6, left: 10, right: 10, height: 12, justifyContent: 'flex-end', backgroundColor: '#d9f28a30' },
  targetLine: { height: 2, backgroundColor: '#d9f28a', opacity: 0.95 },
  resultCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 18, padding: 16, gap: 8 },
  cardTitle: { color: '#21332c', fontSize: 19, fontWeight: '800', letterSpacing: -0.5 },
  resultRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  resultValue: { color: '#21332c', fontSize: 15, fontWeight: '700' },
  resultLabel: { color: '#65736b', fontSize: 13, fontWeight: '600' },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 16, padding: 15, gap: 8 },
  statGrid: { flexDirection: 'row', gap: 8 },
  statCard: { flex: 1, backgroundColor: '#f5f6f1', borderRadius: 12, padding: 11, alignItems: 'center', gap: 3 },
  statValue: { color: '#183c32', fontSize: 26, fontWeight: '800' },
  statLabel: { color: '#65736b', fontSize: 11, fontWeight: '700', textAlign: 'center' },
  recentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 9, marginTop: 3, borderTopWidth: 1 },
  recentTitle: { color: '#21332c', fontSize: 14, fontWeight: '700' },
  recentMeta: { color: '#65736b', fontSize: 12, marginTop: 2 },
  recentQty: { color: '#37643b', fontSize: 12, fontWeight: '700' },
  ticketBoardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  openTicket: { borderTopWidth: 1, paddingTop: 10, marginTop: 2, gap: 4 },
  openTicketHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  ticketBadge: { borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  ticketBadgeText: { fontSize: 10, fontWeight: '800' },
  ticketNote: { color: '#815816', backgroundColor: '#fff0d4', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, fontSize: 12, fontWeight: '600' },
  ticketItemLine: { color: '#435349', fontSize: 13, fontWeight: '600' },
  handoverButton: { backgroundColor: '#183c32', borderRadius: 11, paddingVertical: 10, paddingHorizontal: 12, alignItems: 'center', marginTop: 6 },
  handoverButtonText: { fontSize: 13, fontWeight: '800' },
  demoBox: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 14, padding: 13, gap: 4, marginTop: 8 },
  demoTitle: { color: '#21332c', fontSize: 14, fontWeight: '800' },
  demoLine: { color: '#435349', fontSize: 13, fontWeight: '600' }
});
function makeBrandStyles(colors: ThemePackColors, dark: boolean): typeof baseStyles {
  const result = { ...baseStyles };
  const surfaces = new Set(['header', 'profileCard', 'scannerCard', 'resultCard', 'card', 'input', 'demoBox']);
  const text = new Set(['title', 'loginTitle', 'cardTitle', 'itemName', 'resultValue', 'recentTitle', 'resultLabel', 'sub', 'note', 'eyebrow', 'recentMeta', 'statLabel', 'demoTitle', 'demoLine', 'label', 'ticketItemLine']);
  const muted = new Set(['sub', 'note', 'eyebrow', 'recentMeta', 'statLabel', 'resultLabel']);
  const primary = new Set(['action', 'cameraFrame', 'cameraCurtain']);
  const accent = new Set(['brandMark', 'targetLine', 'targetCorner']);
  const accentText = new Set(['actionText']);
  for (const [key, original] of Object.entries(baseStyles)) {
    const style = { ...original } as Record<string, unknown>;
    if (dark && surfaces.has(key)) {
      style.backgroundColor = '#25282e';
      if ('borderColor' in style) style.borderColor = '#41454d';
      if ('borderBottomColor' in style) style.borderBottomColor = '#41454d';
    }
    if (dark && key === 'statCard') style.backgroundColor = '#30343b';
    if (dark && text.has(key)) style.color = muted.has(key) ? '#b7bec9' : '#f1f3f6';
    if (dark && key === 'input') { style.backgroundColor = '#25282e'; style.color = '#f1f3f6'; style.borderColor = '#41454d'; }
    if (dark && key === 'ticketNote') { style.backgroundColor = '#3d3524'; style.color = '#ffe0a8'; }
    if (primary.has(key)) style.backgroundColor = colors.forest;
    if (accent.has(key)) { if ('borderColor' in style) style.borderColor = colors.accent; if (key !== 'targetCorner') style.backgroundColor = colors.accent; }
    if (accentText.has(key)) style.color = readableOn(colors.forest);
    if (key === 'safe' || key === 'scannerLayer') style.backgroundColor = colors.bg;
    (result as Record<string, unknown>)[key] = style;
  }
  return result;
}
