import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Easing, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

type Staff = { id: string; name: string; staffId: string; kitchenId: number; active: boolean };
type OrderItem = { id: string; name: string; quantity: number; kitchenId: number; status?: string };
type Order = { id: string; number: number; status: string; items: OrderItem[] };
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
  const [marked, setMarked] = useState<{ order: Order; item: OrderItem; already: boolean } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  async function scan(result: BarcodeScanningResult) {
    if (locked.current || busy) return;
    locked.current = true; setBusy(true); setMessage('');
    try {
      const match = /^canteen-ready:([0-9a-f-]{36}):([^:]+)$/i.exec(result.data.trim());
      if (!match) throw new Error('This is not a dish QR. Scan the QR printed next to a dish on the kitchen ticket.');
      const orderId = match[1], itemId = decodeURIComponent(match[2]);
      const order = await api<Order>('orders/' + orderId, 'GET', undefined, session.token);
      const scanned = order.items.find(i => i.id === itemId);
      if (!scanned) throw new Error('That dish is not part of this order.');
      if (scanned.kitchenId !== session.staff.kitchenId) throw new Error('This dish belongs to ' + kitchenLabel(scanned.kitchenId) + '. You are assigned to ' + kitchenLabel(session.staff.kitchenId) + '.');
      if (scanned.status === 'Collected') throw new Error('That dish has already been picked up.');
      if (scanned.status === 'Prepared') { setMarked({ order, item: scanned, already: true }); return; }
      const updated = await api<Order>('orders/' + orderId + '/items/' + encodeURIComponent(itemId) + '/prepare', 'POST', undefined, session.token);
      setMarked({ order: updated, item: updated.items.find(i => i.id === itemId) || scanned, already: false });
      onStatsRefresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onSessionExpired(e.message || 'Your staff session ended. Sign in again.'); return; }
      setMessage(e instanceof Error ? e.message : 'Could not mark the dish ready.');
    } finally { setBusy(false); }
  }
  function scanAgain() { locked.current = false; setMarked(null); setMessage(''); }
  if (marked) return <View style={styles.resultCard}>
    <View style={styles.resultRow}><Text style={styles.cardTitle}>Order #{marked.order.number}</Text><Text style={styles.resultLabel}>{marked.already ? 'Already ready' : 'Marked ready'}</Text></View>
    <Text style={styles.resultValue}>{marked.item.quantity} × {marked.item.name}</Text>
    <Text style={styles.resultLabel}>{kitchenLabel(marked.item.kitchenId)} kitchen · {marked.order.status}</Text>
    <Text style={styles.sub}>{marked.already ? 'This dish was already marked ready.' : 'Dish marked ready. The student will be notified.'}</Text>
    <Action title="Scan next dish" onPress={scanAgain} />
  </View>;
  if (message) return <View style={styles.resultCard}><Text style={styles.error}>{message}</Text><Action title="Scan again" onPress={scanAgain} /></View>;
  if (!permission?.granted) return <View style={styles.resultCard}>
    <Text style={styles.sub}>Camera access is needed to scan dish QRs.</Text>
    <Action title="Allow camera" onPress={() => { requestPermission().catch(() => setMessage('Camera permission is unavailable.')); }} />
  </View>;
  return <View style={styles.scannerCard}>
    <View style={styles.cameraFrame}>
      <CameraView style={styles.camera} facing="back" zoom={0} ratio="4:3" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={busy ? undefined : scan} />
      <ScanGuides reduced={reducedMotion} />
    </View>
    <Text style={styles.note}>Point the camera at the QR next to a dish on the kitchen ticket. Only that dish is marked ready.</Text>
    {busy && <ActivityIndicator color={mode === 'dark' ? colors.accent : colors.forest} />}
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
  const sessionToken = session?.token || '';
  const persist = useCallback((next: StaffSession | null) => {
    setSession(next);
    if (next) AsyncStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(next)).catch(() => {});
    else AsyncStorage.removeItem(STAFF_SESSION_KEY).catch(() => {});
  }, []);
  const clearSession = useCallback((message = '') => { persist(null); setLoginError(message); setPin(''); }, [persist]);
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
  useEffect(() => {
    if (!sessionToken) return;
    refreshMe(sessionToken);
    const timer = setInterval(() => refreshMe(sessionToken), 15000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refreshMe(sessionToken); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [sessionToken, refreshMe]);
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
    persist(null); setLoginError(''); setEntryId(''); setPin('');
    if (token) api('staff/logout', 'POST', undefined, token).catch(() => {});
  }
  async function pullRefresh() {
    if (!session || refreshing) return;
    setRefreshing(true);
    try { await Promise.all([refreshMe(session.token), refreshBrand().catch(() => {})]); }
    finally { setRefreshing(false); }
  }
  if (!session) return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}><StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.login} keyboardShouldPersistTaps="handled">
        <View style={[styles.brandMark, { backgroundColor: colors.accent }]}>{logo ? <Image source={{ uri: logo }} style={styles.brandLogo} resizeMode="contain" /> : <Text style={styles.brandEmoji}>🍽️</Text>}</View>
        <Text style={styles.eyebrow}>{name.toUpperCase()}</Text>
        <Text style={styles.loginTitle}>Staff kitchen scanner</Text>
        <Text style={styles.sub}>Sign in with your staff account to mark dishes ready.</Text>
        <Text style={styles.label}>Staff ID</Text>
        <TextInput value={entryId} onChangeText={setEntryId} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. STF101" placeholderTextColor="#89988e" style={styles.input} maxLength={20} />
        <Text style={styles.label}>PIN</Text>
        <TextInput value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="4 to 6 digit PIN" placeholderTextColor="#89988e" style={styles.input} onSubmitEditing={login} />
        {loginError ? <Text style={styles.error}>{loginError}</Text> : null}
        <Action title={loginBusy ? 'Signing in…' : 'Sign in'} disabled={!entryId.trim() || !pin.trim() || loginBusy} onPress={login} />
        <View style={styles.demoBox}>
          <Text style={styles.demoTitle}>Demo staff accounts</Text>
          {sampleAccounts.map(([id, demoPin, kitchen]) => <Text key={id} style={styles.demoLine}>{id} / {demoPin} · {kitchen}</Text>)}
          <Text style={styles.note}>Create, edit or deactivate staff accounts in the dashboard Settings.</Text>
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
      <Text style={styles.note}>You can only mark ready dishes assigned to {kitchenLabel(session.staff.kitchenId)}. Scan the QR next to each dish on the printed kitchen ticket.</Text>
      <StaffScanner session={session} onStatsRefresh={() => { refreshMe(session.token); }} onSessionExpired={message => clearSession(message)} />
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
  demoBox: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfe4db', borderRadius: 14, padding: 13, gap: 4, marginTop: 8 },
  demoTitle: { color: '#21332c', fontSize: 14, fontWeight: '800' },
  demoLine: { color: '#435349', fontSize: 13, fontWeight: '600' }
});
function makeBrandStyles(colors: ThemePackColors, dark: boolean): typeof baseStyles {
  const result = { ...baseStyles };
  const surfaces = new Set(['header', 'profileCard', 'scannerCard', 'resultCard', 'card', 'input', 'demoBox']);
  const text = new Set(['title', 'loginTitle', 'cardTitle', 'itemName', 'resultValue', 'recentTitle', 'resultLabel', 'sub', 'note', 'eyebrow', 'recentMeta', 'statLabel', 'demoTitle', 'demoLine', 'label']);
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
    if (primary.has(key)) style.backgroundColor = colors.forest;
    if (accent.has(key)) { if ('borderColor' in style) style.borderColor = colors.accent; if (key !== 'targetCorner') style.backgroundColor = colors.accent; }
    if (accentText.has(key)) style.color = readableOn(colors.forest);
    if (key === 'safe' || key === 'scannerLayer') style.backgroundColor = colors.bg;
    (result as Record<string, unknown>)[key] = style;
  }
  return result;
}
