# Find where each caption line sits in the voice take with the offline Windows recognizer (System.Speech, en-US).
# The grammar is the script itself (each line, and runs of up to -MaxRun neighbouring lines spoken without a break, each also without its first word),
# so the recognizer only has to say which line it heard and where. Output: out/vo_align.tsv
param([string]$Wav = "out/voice16k.wav", [string]$Lines = "out/vo_lines.txt", [string]$Out = "out/vo_align.tsv", [int]$MaxRun = 2)
Add-Type -AssemblyName System.Speech
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @"
using System; using System.Speech.Recognition; using System.Threading; using System.Text; using System.Globalization;
public static class VoAlign {
  // each phrase also without its first word ("~" in the key): a voice can swallow a short opening word like "with"
  static void Add(Choices ch, string text, string key) {
    ch.Add(new SemanticResultValue(text, key));
    int sp = text.IndexOf(' '); if (sp > 0 && text.Split(' ').Length >= 4) ch.Add(new SemanticResultValue(text.Substring(sp + 1), "~" + key));
  }
  public static string Run(string wav, string[] lines, int maxRun) {
    var sb = new StringBuilder();
    using (var eng = new SpeechRecognitionEngine(new CultureInfo("en-US"))) {
      var ch = new Choices();
      for (int i = 0; i < lines.Length; i++) {
        string text = lines[i], key = i.ToString(); Add(ch, text, key);
        for (int k = i + 1; k < lines.Length && k < i + maxRun; k++) { text += " " + lines[k]; key += "+" + k; Add(ch, text, key); }   // runs of lines spoken without a break
      }
      var gb = new GrammarBuilder(new SemanticResultKey("line", ch)); gb.Culture = eng.RecognizerInfo.Culture;
      eng.LoadGrammar(new Grammar(gb));
      eng.SetInputToWaveFile(wav);
      eng.EndSilenceTimeout = TimeSpan.FromMilliseconds(150); eng.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(250);
      var done = new ManualResetEvent(false);
      eng.SpeechRecognized += (s, e) => {
        var a = e.Result.Audio; var v = (string)e.Result.Semantics["line"].Value;
        sb.AppendFormat(CultureInfo.InvariantCulture, "OK\t{0}\t{1:F3}\t{2:F3}\t{3:F2}\t{4}\n", v, a.AudioPosition.TotalSeconds, a.Duration.TotalSeconds, e.Result.Confidence, e.Result.Text);
        bool dropped = v.StartsWith("~"); var ids = v.TrimStart('~').Split('+'); var w = e.Result.Words; int n = dropped ? -1 : 0;
        for (int k = 0; k + 1 < ids.Length; k++) {          // each seam in a run: where one line's last word ends and the next one's first word starts
          n += lines[int.Parse(ids[k])].Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Length;
          if (w.Count > n) { var w1 = e.Result.GetAudioForWordRange(w[n - 1], w[n - 1]); var w2 = e.Result.GetAudioForWordRange(w[n], w[n]);
            sb.AppendFormat(CultureInfo.InvariantCulture, "SPLIT\t{0}\t{1:F3}\t{2:F3}\t{3}|{4}\t{5}\n", v, (w1.AudioPosition + w1.Duration).TotalSeconds, w2.AudioPosition.TotalSeconds, w[n - 1].Text, w[n].Text, k); }
        }
      };
      eng.SpeechRecognitionRejected += (s, e) => { var a = e.Result.Audio; sb.AppendFormat(CultureInfo.InvariantCulture, "REJ\t-\t{0:F3}\t{1:F3}\t{2:F2}\t{3}\n", a == null ? -1 : a.AudioPosition.TotalSeconds, a == null ? 0 : a.Duration.TotalSeconds, e.Result.Confidence, e.Result.Text); };
      eng.RecognizeCompleted += (s, e) => done.Set();
      eng.RecognizeAsync(RecognizeMode.Multiple);
      done.WaitOne();
    }
    return sb.ToString();
  }
}
"@
$l = Get-Content -Encoding utf8 $Lines
$r = [VoAlign]::Run((Resolve-Path $Wav).Path, $l, $MaxRun)
[IO.File]::WriteAllText((Join-Path (Get-Location) $Out), $r)
$r
