// Loading by URL: the engine's only request code. loadFigureAssets and loadMotionLibrary fall back to these when the
// caller gives a URL and no `read`; a game that passes its own bytes calls readFigureAssets / motionLibrary instead,
// never references this module, and its bundle carries no request code (three's FileLoader, GLTFLoader).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** A URL as an ArrayBuffer through three's FileLoader. */
export const readUrl = (url) => new THREE.FileLoader().setResponseType('arraybuffer').loadAsync(url);

/** A texture from an image URL through three's TextureLoader. */
export const textureUrl = (url) => new THREE.TextureLoader().loadAsync(url);

/** A glTF from a URL through three's GLTFLoader. */
export const gltfUrl = (url) => new GLTFLoader().loadAsync(url);
