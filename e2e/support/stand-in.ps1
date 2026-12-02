Add-Type -AssemblyName System.Windows.Forms
$form = New-Object Windows.Forms.Form
$form.Text = $args[0]
$form.WindowState = 'Minimized'
$form.Add_Shown({ [Console]::WriteLine('ready') })
[Windows.Forms.Application]::Run($form)
