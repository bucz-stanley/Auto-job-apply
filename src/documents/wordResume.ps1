# Drives Microsoft Word to read and print one of the candidate's own resume files (Windows only).
# It decides nothing: `dump` lists a document's paragraphs, `build` applies a list of edits worked
# out elsewhere, keeps the layout as it was, prints the result to a PDF and reports what it measured
# before and after. The original file is never opened for writing.
#
#   powershell -File wordResume.ps1 dump  <docx>
#   powershell -File wordResume.ps1 build <docx> <ops.json> <out.pdf>
#
# ops.json: [{"i": 12, "op": "set", "text": "new words"}, {"i": 14, "op": "delete"}]
param(
  [Parameter(Mandatory = $true)][string]$Command,
  [Parameter(Mandatory = $true)][string]$Docx,
  [string]$OpsFile = "",
  [string]$OutPdf = ""
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# The headings a resume's sections open with, lower case. A heading is kept with what follows it.
$HEADS = @(
  "executive summary", "objective", "summary", "profile", "professional summary", "experience", "professional experience", "work experience", "research experience",
  "education", "honors and awards", "honors & awards", "awards", "publications", "selected presentations", "presentations", "affiliations and leadership",
  "affiliations & leadership", "skills", "core competency", "core competencies", "technical skills", "key skills", "teaching assistantships", "contact", "references",
  "certifications", "projects", "leadership"
)

function Norm([string]$t) { return (($t -replace "[\r\a]", "") -replace "\s+", " ").Trim().ToLower() }

# Where the layout stands: the things an edit must not change, and the page each section heading is on.
function Get-Layout($doc) {
  $doc.Repaginate()
  $borders = 0
  $emptyBullets = 0
  $found = @()
  $count = $doc.Paragraphs.Count
  for ($k = 1; $k -le $count; $k++) {
    $p = $doc.Paragraphs.Item($k)
    $text = Norm $p.Range.Text
    $ruled = $false
    foreach ($side in -1, -3) {
      try { if ($p.Borders.Item($side).LineStyle -ne 0) { $ruled = $true } } catch { }
    }
    if ($ruled) { $borders++ }
    if ($text -eq "" -and $p.Range.ListFormat.ListType -ne 0) { $emptyBullets++ }
    if ($text -ne "" -and $HEADS -contains $text) {
      $r = $p.Range
      $r.Collapse(1)
      $page = [int]$r.Information(3)
      # The page of the next paragraph that says something: a heading alone at the foot of a page is an orphan.
      $nextPage = $page
      for ($n = $k + 1; $n -le [Math]::Min($count, $k + 6); $n++) {
        $q = $doc.Paragraphs.Item($n)
        if ((Norm $q.Range.Text) -ne "") {
          $qr = $q.Range
          $qr.Collapse(1)
          $nextPage = [int]$qr.Information(3)
          break
        }
      }
      $found += [pscustomobject]@{ text = $text; page = $page; nextPage = $nextPage }
    }
  }
  $shapes = [int]$doc.Shapes.Count + [int]$doc.InlineShapes.Count
  return [pscustomobject]@{ pages = [int]$doc.ComputeStatistics(2); shapes = $shapes; borders = $borders; emptyBullets = $emptyBullets; headings = @($found) }
}

$word = $null
$doc = $null
$temp = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0

  if ($Command -eq "dump") {
    # Read-only: nothing here can change the file.
    $doc = $word.Documents.Open($Docx, $false, $true)
    $out = @()
    $i = 0
    foreach ($p in $doc.Paragraphs) {
      $i++
      $text = ($p.Range.Text -replace "[\r\a]", "")
      $out += [pscustomobject]@{ i = $i; t = $text; list = [int]($p.Range.ListFormat.ListType -ne 0) }
    }
    ConvertTo-Json -Compress -InputObject @($out)
  }
  elseif ($Command -eq "build") {
    # The edits are made to a copy in the temp folder, so the candidate's own file stays as it was.
    $temp = Join-Path ([System.IO.Path]::GetTempPath()) ("resume-" + [guid]::NewGuid().ToString("N") + ".docx")
    Copy-Item -LiteralPath $Docx -Destination $temp
    # Parsed from the text itself: piping it in wraps the whole list as one item in Windows PowerShell 5.1, and the sort below would do nothing.
    $opsText = Get-Content -LiteralPath $OpsFile -Raw -Encoding UTF8
    $parsed = ConvertFrom-Json -InputObject $opsText
    $ops = @($parsed)
    # Guard: the list must hold edits, not one list inside another.
    if ($ops.Count -gt 0 -and $null -eq $ops[0].PSObject.Properties["i"]) { throw "the edit list was not read as a flat list of edits" }
    $doc = $word.Documents.Open($temp, $false, $false)
    $before = Get-Layout $doc

    # Highest paragraph first, so an edit never moves the paragraphs still to be edited.
    foreach ($o in ($ops | Sort-Object -Property { [int]$_.i } -Descending)) {
      try {
        $p = $doc.Paragraphs.Item([int]$o.i)
        # Every edit names the words it expects to find. A paragraph that holds anything else is not touched.
        if ((Norm $p.Range.Text) -ne (Norm ([string]$o.was))) { throw "paragraph $($o.i) holds '$((Norm $p.Range.Text))' and not what the edit expects" }
        if ($o.op -eq "set") {
          $r = $p.Range
          [void]$r.MoveEnd(1, -1)
          $r.Text = [string]$o.text
        }
        elseif ($o.op -eq "delete") {
          try { [void]$p.Range.Delete() }
          catch {
            # The last paragraph of a table cell cannot be removed: it is emptied, and its bullet taken off.
            $r = $p.Range
            [void]$r.MoveEnd(1, -1)
            $r.Text = ""
            try { $p.Range.ListFormat.RemoveNumbers() } catch { }
          }
        }
      }
      catch {
        throw ("edit " + $o.op + " on paragraph " + $o.i + " of " + $doc.Paragraphs.Count + " failed: " + $_.Exception.Message)
      }
    }

    # A heading is kept with what follows it, so no heading is left alone at the foot of a page.
    $count = $doc.Paragraphs.Count
    for ($k = 1; $k -le $count; $k++) {
      $p = $doc.Paragraphs.Item($k)
      $text = Norm $p.Range.Text
      if ($text -ne "" -and $HEADS -contains $text) { $p.KeepWithNext = $true }
    }
    $doc.Repaginate()

    # A section that the edits pulled up onto an earlier page than it began on goes back to where it began.
    $after = Get-Layout $doc
    $pulled = $false
    foreach ($h in $after.headings) {
      $was = $before.headings | Where-Object { $_.text -eq $h.text } | Select-Object -First 1
      if ($was -and $h.page -lt $was.page) {
        for ($k = 1; $k -le $doc.Paragraphs.Count; $k++) {
          $p = $doc.Paragraphs.Item($k)
          if ((Norm $p.Range.Text) -eq $h.text) { $p.PageBreakBefore = $true; $pulled = $true; break }
        }
      }
    }
    if ($pulled) { $after = Get-Layout $doc }

    $doc.ExportAsFixedFormat($OutPdf, 17)
    ConvertTo-Json -Compress -Depth 6 -InputObject ([pscustomobject]@{ before = $before; after = $after })
  }
  else {
    throw "unknown command $Command"
  }
}
finally {
  if ($doc -ne $null) { try { $doc.Close($false) } catch { } }
  if ($word -ne $null) { try { $word.Quit() } catch { } }
  if ($temp -ne $null -and (Test-Path -LiteralPath $temp)) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
}
