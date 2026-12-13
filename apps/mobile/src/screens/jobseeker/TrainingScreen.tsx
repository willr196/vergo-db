import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { trainingApi } from '../../api';
import { ErrorState, LoadingScreen } from '../../components';
import { borderRadius, colors, spacing, typography } from '../../theme';
import { formatDate } from '../../utils';
import type { RootStackParamList, TrainingCourseSummary, TrainingSummary } from '../../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Training'>;

// My training: the staff courses, the same as on the website. Each opens on
// its own screen: lessons, then a quiz the server marks.
export function TrainingScreen({ navigation }: Props) {
  const [summary, setSummary] = useState<TrainingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    try { setSummary(await trainingApi.getSummary()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed to load your training'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  // Coming back from a course shows the new state.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading && !summary) return <LoadingScreen message="Loading your training..." />;
  if (error && !summary) return <SafeAreaView style={styles.container}><Header onBack={() => navigation.goBack()} /><ErrorState message={error} onRetry={() => load()} /></SafeAreaView>;
  if (!summary) return null;

  const pct = summary.total ? Math.round((summary.passed / summary.total) * 100) : 0;

  return (
    <SafeAreaView style={styles.container}>
      <Header onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.primary} />}>
        <Text style={styles.lede}>Short courses, a few minutes each. Read the lessons, pass the quiz with {summary.passMark}% or more, and get a certificate.</Text>
        <Text style={styles.count}>{summary.passed} of {summary.total} courses passed</Text>
        <View style={styles.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: summary.total, now: summary.passed }}>
          <View style={[styles.barFill, { width: `${pct}%` }]} />
        </View>
        {summary.courses.map((c) => (
          <CourseCard key={c.key} course={c} isNext={c.key === summary.next} onPress={() => navigation.navigate('TrainingCourse', { courseKey: c.key })} />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

function statusText(c: TrainingCourseSummary): string {
  if (c.status === 'passed') return `Passed ${formatDate(c.passedAt!)} · ${c.passedScore}%`;
  if (c.status === 'outdated') return 'Updated since you passed: take it again';
  if (c.status === 'failed') return `Not passed yet · last try ${c.lastScore}%`;
  return `${c.lessons} lessons · ${c.questions} questions`;
}

function CourseCard({ course, isNext, onPress }: { course: TrainingCourseSummary; isNext: boolean; onPress: () => void }) {
  const done = course.status === 'passed';
  return (
    <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityLabel={`${course.title}: ${statusText(course)}`}>
      <View style={[styles.card, isNext && styles.cardNext]}>
        <View style={[styles.dot, done && styles.dotDone]}><Text style={[styles.dotText, done && styles.dotTextDone]}>{done ? '✓' : course.status === 'outdated' ? '↻' : ''}</Text></View>
        <View style={styles.cardCopy}>
          {course.startHere && <Text style={styles.flag}>START HERE</Text>}
          <Text style={styles.cardTitle}>{course.title}</Text>
          <Text style={styles.cardSummary}>{course.summary}</Text>
          <Text style={styles.cardMeta}>{course.minutes} min · {course.forWho}</Text>
          <Text style={[styles.cardState, done && styles.cardStateDone, isNext && styles.cardStateNext]}>{statusText(course)}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </View>
    </TouchableOpacity>
  );
}

function Header({ onBack }: { onBack: () => void }) {
  return <View style={styles.header}><TouchableOpacity onPress={onBack}><Text style={styles.back}>← Back</Text></TouchableOpacity><Text style={styles.headerTitle}>My training</Text><View style={styles.headerSpacer} /></View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.surfaceBorder },
  back: { color: colors.primaryDark, fontSize: typography.fontSize.md, fontWeight: '600' as const },
  headerTitle: { color: colors.textPrimary, fontSize: typography.fontSize.lg, fontWeight: '700' as const },
  headerSpacer: { width: 50 },
  content: { padding: spacing.lg },
  lede: { color: colors.textSecondary, fontSize: typography.fontSize.md, lineHeight: 23, marginBottom: spacing.md },
  count: { color: colors.textPrimary, fontSize: typography.fontSize.md, fontWeight: '700' as const, marginBottom: spacing.sm },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceStrong, borderWidth: 1, borderColor: colors.surfaceBorder, overflow: 'hidden', marginBottom: spacing.lg },
  barFill: { height: '100%', backgroundColor: colors.primary },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceStrong, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: borderRadius.lg, padding: spacing.md, marginBottom: spacing.md },
  cardNext: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  dot: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.surfaceBorderStrong, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  dotDone: { backgroundColor: colors.success, borderColor: colors.success },
  dotText: { color: colors.textSecondary, fontWeight: '700' as const },
  dotTextDone: { color: colors.textInverse },
  cardCopy: { flex: 1 },
  flag: { color: colors.primaryDark, fontSize: typography.fontSize.xs, fontWeight: '700' as const, letterSpacing: 1, marginBottom: 2 },
  cardTitle: { color: colors.textPrimary, fontSize: typography.fontSize.md, fontWeight: '700' as const },
  cardSummary: { color: colors.textSecondary, fontSize: typography.fontSize.sm, marginTop: 2 },
  cardMeta: { color: colors.textMuted, fontSize: typography.fontSize.xs, marginTop: 2 },
  cardState: { color: colors.textSecondary, fontSize: typography.fontSize.sm, marginTop: spacing.xs },
  cardStateDone: { color: colors.success },
  cardStateNext: { color: colors.primaryDark, fontWeight: '700' as const },
  chevron: { color: colors.textMuted, fontSize: typography.fontSize.xl, marginLeft: spacing.sm },
});

export default TrainingScreen;
