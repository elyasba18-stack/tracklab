import { describe, expect, it } from 'vitest';
import { classifySpeechError, getSpeechRecognition, joinTranscript } from '../dictation';

describe('dictée du copilote (v8.1.1)', () => {
  it('distingue micro refusé, service indisponible et silence', () => {
    expect(classifySpeechError('not-allowed')).toBe('denied');
    expect(classifySpeechError('service-not-allowed')).toBe('denied');
    expect(classifySpeechError('audio-capture')).toBe('unavailable');
    expect(classifySpeechError('network')).toBe('unavailable');
    expect(classifySpeechError('no-speech')).toBe('silent');
    expect(classifySpeechError('aborted')).toBe('silent');
    expect(classifySpeechError(undefined)).toBe('silent');
  });

  it('assemble la transcription provisoire en une phrase propre', () => {
    const results = [[{ transcript: ' 3x10 développé ' }], [{ transcript: 'couché  75 kg' }], []];
    expect(joinTranscript(results)).toBe('3x10 développé couché 75 kg');
    expect(joinTranscript([])).toBe('');
  });

  it('signale l’absence d’API vocale sans erreur (repli sur le clavier)', () => {
    expect(getSpeechRecognition()).toBeUndefined(); // environnement de test : pas de window
  });

  it('lance l’écoute dans le geste utilisateur, avec repli silencieux', async () => {
    const dock = (await import('../components/CopilotDock.tsx?raw')).default as string;
    // Ouverture et écoute dans le même gestionnaire de clic.
    expect(dock).toMatch(/function toggleOpen\(\) \{[\s\S]*setOpen\(true\);[\s\S]*dictation\.start\(\)/);
    expect(dock).toContain('onClick={toggleOpen}');
    // Micro refusé ou API absente : focus du champ texte, aucune alerte.
    expect(dock).toMatch(/if \(!listening\) setFocusTick/);
    expect(dock).not.toMatch(/alert\(/);
  });
});
