# Commits only through this devenv shell. A devenv.nix takes it over with:
#   imports = [ ./scripts/devenv-guard.nix ];
{
  env.PI_HAND_DEVENV = "1";
  # A failed installer says why, and the shell still opens.
  enterShell = ''
    bash "$DEVENV_ROOT/scripts/devenv-guard.sh" install || true
  '';
}
