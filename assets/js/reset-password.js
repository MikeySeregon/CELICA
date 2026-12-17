import { supabase } from './supabase.js'

const form = document.getElementById('reset-form')
const errorText = document.getElementById('error')

// El enlace del correo de recuperación trae la sesión en la URL; supabase-js la toma al iniciar
const { data: { session } } = await supabase.auth.getSession()

if (session) {
	form.classList.remove('d-none')
} else {
	errorText.textContent = 'El enlace no es válido o ya expiró. Solicita uno nuevo desde "¿Olvidaste tu contraseña?" en el inicio de sesión.'
}

form.addEventListener('submit', async (e) => {
	e.preventDefault()
	errorText.textContent = ''

	const password = document.getElementById('password').value
	const password2 = document.getElementById('password2').value

	if (password !== password2) {
		errorText.textContent = 'Las contraseñas no coinciden.'
		return
	}

	const { error } = await supabase.auth.updateUser({ password })

	if (error) {
		errorText.textContent = error.message
		return
	}

	await supabase.auth.signOut()
	alert('Contraseña actualizada correctamente. Inicia sesión con tu nueva contraseña.')
	window.location.href = 'login.html'
})
