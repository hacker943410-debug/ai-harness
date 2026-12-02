# Read-only Word render; closes only the document and Word instance it creates.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$InputPath,
 [Parameter(Mandatory=$true)][string]$PdfPath,
 [string]$SopPageMapPath
)
$ErrorActionPreference='Stop'
$inputFile=[IO.Path]::GetFullPath($InputPath)
$outputFile=[IO.Path]::GetFullPath($PdfPath)
if(-not(Test-Path -LiteralPath $inputFile -PathType Leaf)){throw 'INPUT_MISSING'}
if(Test-Path -LiteralPath $outputFile){throw 'OUTPUT_EXISTS_PRESERVED'}
if($inputFile -eq $outputFile){throw 'SOURCE_OVERWRITE_REFUSED'}
$sourceHash=(Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
$pageMap=[ordered]@{}
if($SopPageMapPath){
 $mapFile=[IO.Path]::GetFullPath($SopPageMapPath)
 if($mapFile -eq $outputFile -or (Test-Path -LiteralPath $mapFile)){throw 'PAGE_MAP_OUTPUT_EXISTS_PRESERVED'}
}
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($outputFile))
$word=$null;$document=$null
try {
 $word=New-Object -ComObject Word.Application
 $word.Visible=$false;$word.DisplayAlerts=0;$word.AutomationSecurity=3
 $document=$word.Documents.Open($inputFile,$false,$true,$false)
 $document.Fields.Update() | Out-Null
 foreach($section in $document.Sections){
  foreach($footer in $section.Footers){$footer.Range.Fields.Update() | Out-Null}
 }
 $document.Repaginate()
 if($SopPageMapPath){
  foreach($bookmark in $document.Bookmarks){
   if($bookmark.Name -cmatch '^SOP_[a-z]+$'){
    $pageMap[$bookmark.Name]=[int]$bookmark.Range.Information(1) # wdActiveEndAdjustedPageNumber
   }
  }
  if($pageMap.Count -eq 0){throw 'SOP_BOOKMARKS_NOT_FOUND'}
 }
 $pages=$document.ComputeStatistics(2)
 $document.ExportAsFixedFormat($outputFile,17)
} finally {
 if($null -ne $document){$document.Close(0);[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)}
 if($null -ne $word){$word.Quit(0);[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word)}
}
if((Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash -ne $sourceHash){throw 'SOURCE_CHANGED'}
$result=[ordered]@{status='WORD_OPEN_AND_PDF_EXPORT_PASS';inputSha256=$sourceHash.ToLowerInvariant();pdfSha256=(Get-FileHash -LiteralPath $outputFile -Algorithm SHA256).Hash.ToLowerInvariant();pages=$pages;renderer='Microsoft Word';fieldRefresh='IN_MEMORY_ONLY_NOT_SAVED_TO_DOCX';visualReview='NOT_RUN';sourceUnchanged=$true}
if($SopPageMapPath){
 [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($mapFile))
 $pageMap | ConvertTo-Json | Out-File -LiteralPath $mapFile -Encoding utf8 -NoClobber
 $result.sopPageMap=$mapFile
}
$result | ConvertTo-Json
exit 0
