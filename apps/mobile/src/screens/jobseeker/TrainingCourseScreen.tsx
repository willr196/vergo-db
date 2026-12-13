import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { trainingApi } from '../../api';
import { ErrorState, LoadingScreen } from '../../components';
import { borderRadius, colors, spacing, typography } from '../../theme';
import { formatDate } from '../../utils';
import type { RootStackParamList, TrainingAttemptResult, TrainingCertificate, TrainingCourseDetail } from '../../types';

type Props = NativeStackScreenProps<RootStackParamList, 'TrainingCourse'>;

type Stage = { kind: 'lesson'; index: number } | { kind: 'quiz' } | { kind: 'result'; result: TrainingAttemptResult } | { kind: 'certificate'; certificate: TrainingCertificate };

function shuffled(n: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// One course: lessons one at a time, then the quiz. The server marks it; a
// fail says only which questions were wrong, a pass gives the answers and
// the certificate. The same course as on the website.
export function TrainingCourseScreen({ navigation, route }: Props) {
  const { courseKey } = route.params;
  const [detail, setDetail] = useState<TrainingCourseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'lesson', index: 0 });
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [orderSeed, setOrderSeed] = useState(0);
  const scroll = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setDetail(await trainingApi.getCourse(courseKey)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Course not found'); }
  }, [courseKey]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [stage]);

  // Options in a fresh order for each try.
  const order = useMemo(() => {
    const out: Record<string, number[]> = {};
    detail?.course.quiz.forEach((q) => { out[q.id] = shuffled(q.options.length); });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, orderSeed]);

  if (error && !detail) return <SafeAreaView style={styles.container}><Header title="Training" onBack={() => navigation.goBack()} /><ErrorState message={error} onRetry={load} /></SafeAreaView>;
  if (!detail) return <LoadingScreen message="Loading the course..." />;

  const { course, state, review } = detail;
  const lessons = course.lessons;
  const passedNow = state.status === 'passed';
  const reviewById = Object.fromEntries((review ?? []).map((r) => [r.id, r]));

  const send = async () => {
    const missing = course.quiz.filter((q) => chosen[q.id] === undefined).length;
    if (missing) { setNotice(missing === 1 ? 'One question still needs an answer.' : `${missing} questions still need an answer.`); return; }
    setSending(true);
    setNotice(null);
    try {
      const result = await trainingApi.attempt(course.key, chosen);
      setChosen({});
      setOrderSeed((n) => n + 1);
      if (result.passed) await load();
      setStage({ kind: 'result', result });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not send your answers');
    } finally {
      setSending(false);
    }
  };

  const showCertificate = async () => {
    try { setStage({ kind: 'certificate', certificate: await trainingApi.getCertificate(course.key) }); }
    catch (e) { setNotice(e instanceof Error ? e.message : 'Could not load the certificate'); }
  };

  const stepIndex = stage.kind === 'lesson' ? stage.index : lessons.length;

  return (
    <SafeAreaView style={styles.container}>
      <Header title={course.title} onBack={() => navigation.goBack()} />
      <ScrollView ref={scroll} contentContainerStyle={styles.content}>
        {stage.kind !== 'certificate' && (
          <>
            <Text style={styles.meta}>{course.minutes} min · {lessons.length} lessons · {course.quiz.length} questions</Text>
            {passedNow && stage.kind === 'lesson' && (
              <View style={styles.passedBox}>
                <Text style={styles.passedText}>You passed this course on {formatDate(state.passedAt!)} with {state.passedScore}%.</Text>
                <View style={styles.row}>
                  <Button label="Certificate" onPress={showCertificate} kind="secondary" />
                  <Button label="See the answers" onPress={() => setStage({ kind: 'quiz' })} kind="quiet" />
                </View>
              </View>
            )}
            <View style={styles.steps}>
              {lessons.map((l, i) => (
                <TouchableOpacity key={l.title} style={[styles.step, i < stepIndex && styles.stepDone, i === stepIndex && styles.stepHere]} onPress={() => setStage({ kind: 'lesson', index: i })} accessibilityLabel={`Lesson ${i + 1}: ${l.title}`} />
              ))}
              <TouchableOpacity onPress={() => setStage({ kind: 'quiz' })} style={[styles.stepQuiz, stepIndex >= lessons.length && styles.stepQuizHere]}>
                <Text style={[styles.stepQuizText, stepIndex >= lessons.length && styles.stepQuizTextHere]}>Quiz</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {stage.kind === 'lesson' && (() => {
          const l = lessons[stage.index];
          const last = stage.index === lessons.length - 1;
          return (
            <View style={styles.card}>
              <Text style={styles.small}>Lesson {stage.index + 1} of {lessons.length}</Text>
              <Text style={styles.title}>{l.title}</Text>
              {l.body.map((p) => <Text key={p} style={styles.body}>{p}</Text>)}
              {l.points && l.points.length > 0 && (
                <View style={styles.points}>
                  {l.points.map((p) => <Text key={p} style={styles.point}><Text style={styles.tick}>✓ </Text>{p}</Text>)}
                </View>
              )}
              <View style={styles.row}>
                {stage.index > 0 && <Button label="Back" kind="secondary" onPress={() => setStage({ kind: 'lesson', index: stage.index - 1 })} />}
                <Button label={last ? 'Start the quiz →' : 'Next →'} onPress={() => setStage(last ? { kind: 'quiz' } : { kind: 'lesson', index: stage.index + 1 })} />
              </View>
            </View>
          );
        })()}

        {stage.kind === 'quiz' && (
          <View>
            <Text style={styles.title}>{review ? 'The answers' : 'Quiz'}</Text>
            <Text style={styles.body}>{review ? 'You passed, so here are the answers and why.' : `${course.quiz.length} questions. You need ${course.passMark}% to pass.`}</Text>
            {course.quiz.map((q, qi) => {
              const r = reviewById[q.id];
              return (
                <View key={q.id} style={styles.card}>
                  <Text style={styles.question}>{qi + 1}. {q.q}</Text>
                  {(order[q.id] ?? []).map((oi) => {
                    const picked = chosen[q.id] === oi;
                    const right = r && r.answer === oi;
                    return (
                      <TouchableOpacity
                        key={oi}
                        disabled={Boolean(review)}
                        onPress={() => setChosen((c) => ({ ...c, [q.id]: oi }))}
                        style={[styles.option, (picked || right) && styles.optionPicked]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: picked || Boolean(right) }}
                      >
                        <View style={[styles.radio, (picked || right) && styles.radioOn]} />
                        <Text style={styles.optionText}>{q.options[oi]}</Text>
                      </TouchableOpacity>
                    );
                  })}
                  {r && <Text style={styles.why}>{r.why}</Text>}
                </View>
              );
            })}
            {notice && <Text style={styles.notice}>{notice}</Text>}
            <View style={styles.row}>
              <Button label="Back to the lessons" kind="secondary" onPress={() => setStage({ kind: 'lesson', index: lessons.length - 1 })} />
              {review
                ? <Button label="All courses" onPress={() => navigation.goBack()} />
                : <Button label={sending ? 'Marking…' : 'Send my answers'} onPress={send} disabled={sending} />}
            </View>
          </View>
        )}

        {stage.kind === 'result' && (() => {
          const res = stage.result;
          const wrong = res.results.filter((x) => !x.correct);
          const byId = Object.fromEntries(course.quiz.map((q, i) => [q.id, { q, n: i + 1 }]));
          return (
            <View style={[styles.card, styles.center]}>
              <View style={[styles.score, res.passed && styles.scorePassed]}><Text style={[styles.scoreText, res.passed && styles.scoreTextPassed]}>{res.score}%</Text></View>
              <Text style={[styles.title, styles.centerText]}>{res.passed ? 'You passed' : 'Not this time'}</Text>
              <Text style={[styles.body, styles.centerText]}>
                {res.correct} of {res.total} right. {res.passed ? (wrong.length ? 'Have a look at the ones you missed.' : 'Every one right.') : `You need ${res.passMark}% to pass. Go back over the lessons, then try again.`}
              </Text>
              {wrong.map((x) => (
                <Text key={x.id} style={styles.missed}>
                  {byId[x.id] ? `${byId[x.id].n}. ${byId[x.id].q.q}` : ''}
                  {res.passed && x.answer !== undefined && byId[x.id] ? `\n${byId[x.id].q.options[x.answer]}. ${x.why}` : ''}
                </Text>
              ))}
              <View style={styles.row}>
                {res.passed
                  ? <><Button label="Get your certificate" onPress={showCertificate} /><Button label="Next course" kind="secondary" onPress={() => navigation.goBack()} /></>
                  : <><Button label="Back to the lessons" onPress={() => setStage({ kind: 'lesson', index: 0 })} /><Button label="Try again" kind="secondary" onPress={() => setStage({ kind: 'quiz' })} /></>}
              </View>
            </View>
          );
        })()}

        {stage.kind === 'certificate' && (
          <View>
            <View style={styles.cert}>
              <Text style={styles.certBrand}>VERGO</Text>
              <Text style={styles.certKicker}>CERTIFICATE OF COMPLETION</Text>
              <Text style={styles.certSmall}>This is to certify that</Text>
              <Text style={styles.certName}>{stage.certificate.name || 'VERGO staff'}</Text>
              <Text style={styles.certSmall}>has completed the VERGO staff course</Text>
              <Text style={styles.certCourse}>{stage.certificate.course}</Text>
              <Text style={styles.certFacts}>Passed {formatDate(stage.certificate.passedAt)} · {stage.certificate.score}% · Ref {stage.certificate.reference}</Text>
              {!stage.certificate.current && <Text style={styles.certSmall}>The course has been updated since this pass.</Text>}
            </View>
            <Text style={styles.small}>To print it, open My training on the VERGO website.</Text>
            <View style={styles.row}><Button label="Back to the course" kind="secondary" onPress={() => setStage({ kind: 'lesson', index: 0 })} /></View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Button({ label, onPress, kind = 'primary', disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'quiet'; disabled?: boolean }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} accessibilityRole="button" style={[styles.btn, kind === 'primary' && styles.btnPrimary, kind === 'secondary' && styles.btnSecondary, disabled && styles.btnDisabled]}>
      <Text style={[styles.btnText, kind === 'primary' && styles.btnTextPrimary]}>{label}</Text>
    </TouchableOpacity>
  );
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  return <View style={styles.header}><TouchableOpacity onPress={onBack}><Text style={styles.back}>← Back</Text></TouchableOpacity><Text style={styles.headerTitle} numberOfLines={1}>{title}</Text><View style={styles.headerSpacer} /></View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.surfaceBorder },
  back: { color: colors.primaryDark, fontSize: typography.fontSize.md, fontWeight: '600' as const },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.textPrimary, fontSize: typography.fontSize.lg, fontWeight: '700' as const, marginHorizontal: spacing.sm },
  headerSpacer: { width: 50 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  meta: { color: colors.textMuted, fontSize: typography.fontSize.sm, marginBottom: spacing.md },
  passedBox: { backgroundColor: colors.successSoft, borderRadius: borderRadius.md, padding: spacing.md, marginBottom: spacing.md },
  passedText: { color: colors.textPrimary, fontSize: typography.fontSize.sm },
  steps: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  step: { flex: 1, height: 8, borderRadius: 4, borderWidth: 1, borderColor: colors.surfaceBorderStrong, marginRight: 6 },
  stepDone: { backgroundColor: colors.primary, borderColor: colors.primary },
  stepHere: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  stepQuiz: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: borderRadius.sm, borderWidth: 1, borderColor: colors.surfaceBorderStrong },
  stepQuizHere: { backgroundColor: colors.primary, borderColor: colors.primary },
  stepQuizText: { color: colors.textMuted, fontSize: typography.fontSize.xs },
  stepQuizTextHere: { color: colors.textInverse, fontWeight: '700' as const },
  card: { backgroundColor: colors.surfaceStrong, borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: borderRadius.lg, padding: spacing.md, marginBottom: spacing.md },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  small: { color: colors.textMuted, fontSize: typography.fontSize.xs, marginBottom: spacing.xs },
  title: { color: colors.textPrimary, fontSize: typography.fontSize.xxl, fontWeight: '700' as const, marginBottom: spacing.sm },
  body: { color: colors.textSecondary, fontSize: typography.fontSize.md, lineHeight: 23, marginBottom: spacing.sm },
  points: { backgroundColor: colors.surface, borderRadius: borderRadius.sm, padding: spacing.md, marginTop: spacing.xs },
  point: { color: colors.textPrimary, fontSize: typography.fontSize.sm, marginBottom: 6 },
  tick: { color: colors.primary, fontWeight: '700' as const },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  question: { color: colors.textPrimary, fontSize: typography.fontSize.md, fontWeight: '700' as const, marginBottom: spacing.sm },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.surfaceBorder, borderRadius: borderRadius.sm, padding: spacing.sm + 2, marginBottom: spacing.sm },
  optionPicked: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.surfaceBorderStrong, marginRight: spacing.sm },
  radioOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  optionText: { flex: 1, color: colors.textPrimary, fontSize: typography.fontSize.sm },
  why: { color: colors.textMuted, fontSize: typography.fontSize.sm, marginTop: spacing.xs },
  notice: { color: colors.error, fontSize: typography.fontSize.sm, marginTop: spacing.sm },
  score: { width: 104, height: 104, borderRadius: 52, borderWidth: 3, borderColor: colors.surfaceBorderStrong, alignItems: 'center', justifyContent: 'center', marginVertical: spacing.md },
  scorePassed: { borderColor: colors.primary },
  scoreText: { color: colors.textPrimary, fontSize: typography.fontSize.xxxl },
  scoreTextPassed: { color: colors.primary },
  missed: { alignSelf: 'stretch', color: colors.textSecondary, fontSize: typography.fontSize.sm, marginTop: spacing.sm },
  btn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 4, borderRadius: borderRadius.sm },
  btnPrimary: { backgroundColor: colors.primary },
  btnSecondary: { borderWidth: 1, borderColor: colors.surfaceBorderStrong },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: colors.textPrimary, fontSize: typography.fontSize.sm, fontWeight: '700' as const },
  btnTextPrimary: { color: colors.textInverse },
  cert: { backgroundColor: colors.surfaceLight, borderRadius: borderRadius.md, padding: spacing.xl, alignItems: 'center', marginBottom: spacing.md, borderWidth: 1, borderColor: colors.surfaceBorderStrong },
  certBrand: { color: colors.textPrimary, fontSize: typography.fontSize.xxl, letterSpacing: 6 },
  certKicker: { color: colors.primaryDark, fontSize: typography.fontSize.xs, letterSpacing: 2, marginTop: spacing.xs },
  certSmall: { color: colors.textSecondary, fontSize: typography.fontSize.sm, marginTop: spacing.md, textAlign: 'center' },
  certName: { color: colors.textPrimary, fontSize: typography.fontSize.xxxl, fontWeight: '700' as const, marginTop: spacing.xs, textAlign: 'center' },
  certCourse: { color: colors.textPrimary, fontSize: typography.fontSize.xl, fontWeight: '700' as const, marginTop: spacing.xs, textAlign: 'center' },
  certFacts: { color: colors.textSecondary, fontSize: typography.fontSize.sm, marginTop: spacing.lg, textAlign: 'center' },
});

export default TrainingCourseScreen;
